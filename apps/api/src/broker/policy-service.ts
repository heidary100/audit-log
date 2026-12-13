import { SystemSleeper, type Sleeper } from '../common/clock.js';
import { HttpManagementClient } from './management-client.js';
import type { ManagementClient } from './management-client.js';
import { PolicyAuditJournal } from './policy-audit.js';
import type { PolicyOperatorConfig } from './policy-config.js';
import {
  PolicyError,
  RETRYABLE_POLICY_CODES,
  planPolicyInstall,
  verifyPolicySnapshot,
  type OperatorPolicyView,
  type PolicyPlan,
  type PolicySnapshot,
  type PolicyVerificationExpectation,
  type PolicyVerificationResult,
  type QueuePolicyView,
  type RegularPolicyView,
} from './policy.js';

export class PolicyAuditIncompleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyAuditIncompleteError';
  }
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface PolicyServiceDependencies {
  readonly client: ManagementClient;
  readonly config: PolicyOperatorConfig;
  readonly journal: PolicyAuditJournal;
  readonly sleeper: Sleeper;
  readonly verificationAttempts?: number;
  readonly verificationDelayMs?: number;
}

export interface PolicyApplyResult {
  readonly plan: PolicyPlan;
  readonly verified: PolicyVerificationResult;
}

interface QueueNameView {
  readonly name: string;
}

interface QueueNamePage {
  readonly items?: QueueNameView[];
}

/**
 * Operator-only policy application and verification. It reads the complete
 * broker policy state, plans from a pure module, mutates at most once through
 * the management API and never deletes, purges or recreates topology.
 */
export class PolicyService {
  private readonly dependencies: PolicyServiceDependencies;
  private readonly verificationAttempts: number;
  private readonly verificationDelayMs: number;

  constructor(dependencies: PolicyServiceDependencies) {
    this.dependencies = dependencies;
    this.verificationAttempts = Math.max(1, dependencies.verificationAttempts ?? 30);
    this.verificationDelayMs = Math.max(0, dependencies.verificationDelayMs ?? 1000);
  }

  private get config(): PolicyOperatorConfig {
    return this.dependencies.config;
  }

  private get vhostPath(): string {
    return encodeURIComponent(this.config.vhost);
  }

  private approvalFields(): { approvalReference?: string } {
    return this.config.approvalReference === undefined
      ? {}
      : { approvalReference: this.config.approvalReference };
  }

  private async fetchAllQueueNames(): Promise<string[]> {
    const pageSize = 100;
    const names: string[] = [];
    for (let page = 1; ; page += 1) {
      const response = await this.dependencies.client.get<QueueNameView[] | QueueNamePage>(
        `/api/queues/${this.vhostPath}?page=${page}&page_size=${pageSize}&columns=name`,
      );
      const batch = Array.isArray(response) ? response : (response?.items ?? []);
      names.push(...batch.map((entry) => entry.name));
      if (batch.length < pageSize) {
        return names;
      }
    }
  }

  /** Read all regular/operator policies, the queue view and every queue name. */
  async fetchSnapshot(): Promise<PolicySnapshot> {
    const vhost = this.vhostPath;
    const regularPolicies =
      (await this.dependencies.client.get<RegularPolicyView[]>(`/api/policies/${vhost}`)) ?? [];
    const operatorPolicies =
      (await this.dependencies.client.get<OperatorPolicyView[]>(
        `/api/operator-policies/${vhost}`,
      )) ?? [];
    const queue = await this.dependencies.client.get<QueuePolicyView>(
      `/api/queues/${vhost}/${encodeURIComponent(this.config.queue)}`,
    );
    if (queue === undefined) {
      throw new PolicyError('missing_queue', `Queue ${this.config.queue} does not exist`);
    }
    const names = await this.fetchAllQueueNames();
    return {
      regularPolicies,
      operatorPolicies,
      queue,
      allQueueNames: names.includes(this.config.queue)
        ? names
        : [this.config.queue, ...names],
    };
  }

  private async verifyWithRetry(
    expected?: PolicyVerificationExpectation,
  ): Promise<PolicyVerificationResult> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.verificationAttempts; attempt += 1) {
      const snapshot = await this.fetchSnapshot();
      try {
        return verifyPolicySnapshot(snapshot, this.config, expected);
      } catch (error) {
        if (!(error instanceof PolicyError) || !RETRYABLE_POLICY_CODES.has(error.code)) {
          throw error;
        }
        lastError = error;
        if (attempt < this.verificationAttempts) {
          await this.dependencies.sleeper.sleep(this.verificationDelayMs);
        }
      }
    }
    throw lastError;
  }

  private async appendConflict(snapshot: PolicySnapshot, error: unknown): Promise<void> {
    const selected = snapshot.queue.policy;
    const selectedPolicy =
      selected === undefined
        ? undefined
        : snapshot.regularPolicies.find((policy) => policy.name === selected);
    await this.dependencies.journal.append({
      action: 'apply',
      mode: this.config.mode,
      vhost: this.config.vhost,
      policyName: this.config.managedPolicyName,
      previousDefinition: selectedPolicy === undefined ? null : { ...selectedPolicy.definition },
      resultingDefinition: null,
      result: 'conflict',
      reason: describeError(error),
      ...this.approvalFields(),
    });
  }

  private async appendFailure(
    plan: PolicyPlan,
    error: unknown,
    resultingDefinition: Record<string, unknown> | null = null,
    reason: string = describeError(error),
  ): Promise<void> {
    await this.dependencies.journal.append({
      action: 'apply',
      mode: this.config.mode,
      vhost: this.config.vhost,
      policyName: plan.policyName,
      previousDefinition: plan.previousDefinition,
      resultingDefinition,
      result: 'failed',
      reason,
      ...this.approvalFields(),
    });
  }

  private async observePolicy(plan: PolicyPlan): Promise<{
    definition: Record<string, unknown> | null;
    note: string;
  }> {
    try {
      const snapshot = await this.fetchSnapshot();
      const policy = snapshot.regularPolicies.find((entry) => entry.name === plan.policyName);
      if (policy === undefined) {
        return { definition: null, note: 'policy not observed' };
      }
      return {
        definition:
          snapshot.queue.effective_policy_definition === undefined
            ? { ...policy.definition }
            : { ...snapshot.queue.effective_policy_definition },
        note: 'policy present',
      };
    } catch {
      return { definition: null, note: 'broker state unknown' };
    }
  }

  /** Plan, audit intent, mutate at most once, verify and audit the outcome. */
  async apply(): Promise<PolicyApplyResult> {
    let snapshot: PolicySnapshot;
    try {
      snapshot = await this.fetchSnapshot();
    } catch (error) {
      try {
        await this.dependencies.journal.append({
          action: 'apply',
          mode: this.config.mode,
          vhost: this.config.vhost,
          policyName: this.config.managedPolicyName,
          previousDefinition: null,
          resultingDefinition: null,
          result: 'failed',
          reason: describeError(error),
          ...this.approvalFields(),
        });
      } catch {
        throw new PolicyAuditIncompleteError(
          'The initial broker state could not be read and the failure audit record could not be written; re-read the broker state.',
        );
      }
      throw error;
    }
    let plan: PolicyPlan;
    try {
      plan = planPolicyInstall(snapshot, this.config);
    } catch (error) {
      await this.appendConflict(snapshot, error);
      throw error;
    }

    await this.dependencies.journal.append({
      action: 'apply',
      mode: this.config.mode,
      vhost: this.config.vhost,
      policyName: plan.policyName,
      previousDefinition: plan.previousDefinition,
      resultingDefinition: plan.definition,
      result: 'pending',
      ...this.approvalFields(),
    });

    if (plan.action !== 'unchanged') {
      try {
        await this.dependencies.client.put(
          `/api/policies/${this.vhostPath}/${encodeURIComponent(plan.policyName)}`,
          {
            pattern: plan.pattern,
            definition: plan.definition,
            priority: plan.priority,
            'apply-to': plan.applyTo,
          },
        );
      } catch (error) {
        const observed = await this.observePolicy(plan);
        try {
          await this.appendFailure(
            plan,
            error,
            observed.definition,
            `${describeError(error)}; ${observed.note}`,
          );
        } catch {
          throw new PolicyAuditIncompleteError(
            'The policy mutation failed and the failure audit record could not be written; re-read the broker state before retrying. The mutation was not repeated.',
          );
        }
        throw error;
      }
    }

    let verified: PolicyVerificationResult;
    try {
      verified = await this.verifyWithRetry({
        policyName: plan.policyName,
        definition: plan.definition,
        pattern: plan.pattern,
        priority: plan.priority,
        applyTo: plan.applyTo,
      });
    } catch (error) {
      const observed = await this.observePolicy(plan);
      try {
        await this.appendFailure(
          plan,
          error,
          observed.definition,
          `${describeError(error)}; applied but verification failed; ${observed.note}`,
        );
      } catch {
        throw new PolicyAuditIncompleteError(
          `Policy ${plan.policyName} was applied but verification failed (${describeError(error)}) and the audit record could not be written; re-read the broker state.`,
        );
      }
      throw error;
    }

    try {
      await this.dependencies.journal.append({
        action: 'apply',
        mode: this.config.mode,
        vhost: this.config.vhost,
        policyName: plan.policyName,
        previousDefinition: plan.previousDefinition,
        resultingDefinition: verified.effectiveDefinition,
        result: plan.action === 'unchanged' ? 'unchanged' : 'applied',
        ...this.approvalFields(),
      });
    } catch {
      // The mutation happened but its outcome record did not. Re-read the live
      // broker state for the operator and never repeat the mutation.
      try {
        await this.fetchSnapshot();
      } catch {
        // Preserve the incomplete-audit signal even if the re-read fails.
      }
      throw new PolicyAuditIncompleteError(
        `Policy ${plan.policyName} was applied but the outcome audit record could not be written; the broker state was re-read and the mutation was not repeated`,
      );
    }

    return { plan, verified };
  }

  /** Read-only verification with a durable audit record. */
  async verify(): Promise<PolicyVerificationResult> {    let verified: PolicyVerificationResult;
    try {
      verified = await this.verifyWithRetry();
    } catch (error) {
      try {
        await this.dependencies.journal.append({
          action: 'verify',
          mode: this.config.mode,
          vhost: this.config.vhost,
          policyName: this.config.managedPolicyName,
          previousDefinition: null,
          resultingDefinition: null,
          result: 'failed',
          reason: describeError(error),
          ...this.approvalFields(),
        });
      } catch {
        throw new PolicyAuditIncompleteError(
          `Verification failed (${describeError(error)}) and the failure audit record could not be written; re-read the broker state.`,
        );
      }
      throw error;
    }

    try {
      await this.dependencies.journal.append({
        action: 'verify',
        mode: this.config.mode,
        vhost: this.config.vhost,
        policyName: verified.policyName,
        previousDefinition: { ...verified.effectiveDefinition },
        resultingDefinition: { ...verified.effectiveDefinition },
        result: 'verified',
        ...this.approvalFields(),
      });
    } catch {
      throw new PolicyAuditIncompleteError(
        `Verification succeeded for ${verified.policyName} but the audit record could not be written; re-read the broker state.`,
      );
    }
    return verified;
  }
}

/** Covered factory for the thin operator script and tests. */
export function createPolicyService(config: PolicyOperatorConfig): PolicyService {
  return new PolicyService({
    client: new HttpManagementClient(
      config.managementUrl,
      config.credentials.username,
      config.credentials.password,
    ),
    config,
    journal: new PolicyAuditJournal(config.auditFilePath),
    sleeper: new SystemSleeper(),
  });
}
