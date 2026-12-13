import { createHash } from 'node:crypto';
import { canonicalizeJson } from '../canonicalization/canonicalize.js';
import type { JsonValue } from '../validation/json.js';
import {
  PolicyProbeError,
  type PolicyBinding,
} from './policy-attestation.js';
import type { PolicyOperatorConfig } from './policy-config.js';
import {
  PolicyError,
  verifyPolicySnapshot,
  type PolicySnapshot,
  type PolicyVerificationResult,
} from './policy.js';
import type { PolicyService } from './policy-service.js';
import type { ReadOnlyPolicyProbe } from './policy-verifier-loop.js';

/**
 * Read-only effective-policy probe for the verifier loop. It uses the existing
 * `PolicyService` snapshot reader and `verifyPolicySnapshot`; it never creates,
 * updates or deletes policy or topology. Missing, mismatched, fingerprint and
 * unreachable failures map to the bounded `PolicyProbeError` taxonomy.
 */

export function computePolicyFingerprint(
  definition: Record<string, unknown>,
): string {
  return createHash('sha256')
    .update(canonicalizeJson(definition as JsonValue), 'utf8')
    .digest('hex');
}

export interface PolicyObservationOptions {
  readonly service: Pick<PolicyService, 'fetchSnapshot'>;
  readonly config: PolicyOperatorConfig;
  readonly expected: PolicyBinding;
}

export interface ObservedPolicyBinding {
  readonly binding: PolicyBinding;
  readonly effectiveDefinition: Record<string, unknown>;
  readonly fingerprint: string;
}

export interface ReadOnlyPolicyProbeOptions extends PolicyObservationOptions {
  readonly expectedFingerprint: string;
}

function probeErrorForVerify(error: unknown): PolicyProbeError {
  if (error instanceof PolicyError && error.code === 'missing_policy') {
    return new PolicyProbeError('policy_missing');
  }
  return new PolicyProbeError('policy_mismatch');
}

function probeErrorForFetch(error: unknown): PolicyProbeError {
  if (error instanceof PolicyError) {
    return new PolicyProbeError(
      error.code === 'missing_policy' || error.code === 'missing_queue'
        ? 'policy_missing'
        : 'policy_mismatch',
    );
  }
  return new PolicyProbeError('broker_unreachable');
}

/** Read-only effective-policy observation; never mutates policy or topology. */
export async function observePolicyBinding(
  options: PolicyObservationOptions,
): Promise<ObservedPolicyBinding> {
  let snapshot: PolicySnapshot;
  try {
    snapshot = await options.service.fetchSnapshot();
  } catch (error) {
    throw probeErrorForFetch(error);
  }
  let verified: PolicyVerificationResult;
  try {
    verified = verifyPolicySnapshot(snapshot, options.config);
  } catch (error) {
    throw probeErrorForVerify(error);
  }
  const fingerprint = computePolicyFingerprint(verified.effectiveDefinition);
  return {
    binding: {
      environment: options.expected.environment,
      brokerCluster: options.expected.brokerCluster,
      vhost: options.expected.vhost,
      queue: options.expected.queue,
      policyFingerprint: fingerprint,
    },
    effectiveDefinition: verified.effectiveDefinition,
    fingerprint,
  };
}

export function createReadOnlyPolicyProbe(
  options: ReadOnlyPolicyProbeOptions,
): ReadOnlyPolicyProbe {
  return async () => {
    const observed = await observePolicyBinding(options);
    if (observed.fingerprint !== options.expectedFingerprint.toLowerCase()) {
      throw new PolicyProbeError('fingerprint_mismatch');
    }
    return observed.binding;
  };
}
