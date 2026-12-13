import { describe, expect, it, vi } from 'vitest';
import type { Sleeper } from '../common/clock.js';
import type { ManagementClient } from './management-client.js';
import type { PolicyAuditRecordInput } from './policy-audit.js';
import type { PolicyAuditJournal } from './policy-audit.js';
import type { PolicyOperatorConfig } from './policy-config.js';
import {
  PolicyAuditIncompleteError,
  PolicyService,
  createPolicyService,
  describeError,
} from './policy-service.js';
import type {
  OperatorPolicyView,
  QueuePolicyView,
  RegularPolicyView,
} from './policy.js';

const queue = 'audit.events.ingest';
const approved = {
  'delayed-retry-type': 'failed',
  'delayed-retry-min': 1000,
  'delayed-retry-max': 30000,
};

const queueArguments: Record<string, unknown> = {
  'x-queue-type': 'quorum',
  'x-delivery-limit': 20,
  'x-dead-letter-exchange': 'audit.events.dlx',
  'x-dead-letter-routing-key': 'audit.event.v1.dlq',
  'x-dead-letter-strategy': 'at-least-once',
  'x-overflow': 'reject-publish',
  'x-max-length': 100000,
  'x-max-length-bytes': 104857600,
};

function config(overrides: Partial<PolicyOperatorConfig> = {}): PolicyOperatorConfig {
  return {
    mode: 'init',
    managementUrl: 'http://127.0.0.1:15672',
    credentials: { username: 'audit-policy-manager', password: 'secret' },
    vhost: '/',
    queue,
    managedPolicyName: 'audit.events.ingest.delayed-retry',
    managedPattern: '^audit\\.events\\.ingest$',
    managedPriority: 10,
    applyTo: 'quorum_queues',
    delayedRetryType: 'failed',
    delayedRetryMinMs: 1000,
    delayedRetryMaxMs: 30000,
    deliveryLimit: 20,
    dlx: 'audit.events.dlx',
    dlqRoutingKey: 'audit.event.v1.dlq',
    maxLength: 100000,
    maxLengthBytes: 104857600,
    ownershipAllowlist: [],
    approvedQueues: [],
    approvalReference: undefined,
    auditFilePath: '/tmp/opencode/audit.jsonl',
    ...overrides,
  };
}

function queueView(overrides: Partial<QueuePolicyView> = {}): QueuePolicyView {
  return {
    name: queue,
    durable: true,
    auto_delete: false,
    arguments: { ...queueArguments },
    ...overrides,
  };
}

function policy(
  name: string,
  overrides: Partial<RegularPolicyView> = {},
): RegularPolicyView {
  return {
    name,
    pattern: '^audit\\.events\\.ingest$',
    'apply-to': 'quorum_queues',
    priority: 10,
    definition: { ...approved },
    ...overrides,
  };
}

class FakeBroker implements ManagementClient {
  regularPolicies: RegularPolicyView[] | undefined = [];
  operatorPolicies: OperatorPolicyView[] | undefined = [];
  queue: QueuePolicyView | undefined = queueView();
  queues: { name: string }[] | undefined = [{ name: queue }, { name: 'audit.events.other' }];
  puts: { path: string; body: Record<string, unknown> }[] = [];
  gets: string[] = [];
  ignorePolicyPut = false;
  ignoreQueuePolicyUpdate = false;
  failPut = false;
  applyPutOnFailure = false;
  putPriorityOverride: number | undefined;
  queueReads = 0;
  failQueueReadAt: number | undefined;
  queuePageAsObject = true;
  onQueueRead: ((count: number) => QueuePolicyView | undefined) | undefined;

  async put(path: string, body: Record<string, unknown>): Promise<void> {
    this.puts.push({ path, body });
    const apply = (): void => {
      if (this.ignorePolicyPut || !path.startsWith('/api/policies/')) {
        return;
      }
      const name = decodeURIComponent(path.split('/').pop() as string);
      const view: RegularPolicyView = {
        name,
        pattern: body['pattern'] as string,
        'apply-to': body['apply-to'] as string,
        priority: this.putPriorityOverride ?? (body['priority'] as number),
        definition: body['definition'] as Record<string, unknown>,
      };
      const existing = this.regularPolicies?.find((entry) => entry.name === name);
      const list = this.regularPolicies ?? [];
      if (existing === undefined) {
        list.push(view);
      } else {
        const index = list.indexOf(existing);
        list[index] = view;
      }
      this.regularPolicies = list;
      if (this.queue !== undefined && !this.ignoreQueuePolicyUpdate) {
        this.queue = {
          ...this.queue,
          policy: name,
          effective_policy_definition: view.definition,
        };
      }
    };
    if (this.failPut) {
      if (this.applyPutOnFailure) {
        apply();
      }
      throw new Error('policy PUT failed');
    }
    apply();
  }

  async post(): Promise<void> {
    return undefined;
  }

  async delete(): Promise<void> {
    return undefined;
  }

  async get<T>(path: string): Promise<T | undefined> {
    this.gets.push(path);
    if (path === `/api/queues/%2F/${queue}`) {
      this.queueReads += 1;
      if (this.failQueueReadAt === this.queueReads) {
        throw new Error('queue read failed');
      }
      if (this.onQueueRead !== undefined) {
        return this.onQueueRead(this.queueReads) as T | undefined;
      }
      return this.queue as T | undefined;
    }
    if (path.startsWith('/api/queues/%2F?')) {
      if (this.queues === undefined) {
        return undefined;
      }
      const url = new URL(`http://disposable${path}`);
      const page = Number(url.searchParams.get('page') ?? '1');
      const pageSize = Number(url.searchParams.get('page_size') ?? '100');
      const slice = this.queues.slice((page - 1) * pageSize, page * pageSize);
      return (this.queuePageAsObject ? { items: slice, item_count: slice.length } : slice) as
        | T
        | undefined;
    }
    if (path === '/api/queues/%2F') {
      return this.queues as T | undefined;
    }
    if (path === '/api/policies/%2F') {
      return this.regularPolicies as T | undefined;
    }
    if (path === '/api/operator-policies/%2F') {
      return this.operatorPolicies as T | undefined;
    }
    return undefined;
  }
}

interface JournalCapture {
  readonly journal: PolicyAuditJournal;
  readonly append: ReturnType<typeof vi.fn>;
  readonly records: PolicyAuditRecordInput[];
}

function fakeJournal(failOnCall?: number): JournalCapture {
  const records: PolicyAuditRecordInput[] = [];
  let calls = 0;
  const append = vi.fn(async (record: PolicyAuditRecordInput) => {
    calls += 1;
    if (failOnCall === calls) {
      throw new Error('journal unavailable');
    }
    records.push(record);
  });
  return { journal: { append } as unknown as PolicyAuditJournal, append, records };
}

function sleeper(): Sleeper & { sleep: ReturnType<typeof vi.fn> } {
  return { sleep: vi.fn(async () => undefined) };
}

function build(
  broker: FakeBroker,
  journal: PolicyAuditJournal,
  options: Partial<PolicyOperatorConfig> = {},
  verificationAttempts = 1,
) {
  const sleep = sleeper();
  const service = new PolicyService({
    client: broker,
    config: config(options),
    journal,
    sleeper: sleep,
    verificationAttempts,
    verificationDelayMs: 5,
  });
  return { service, sleep };
}

describe('PolicyService.apply', () => {
  it('audits, creates the managed policy once and verifies it', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    const result = await service.apply();

    expect(result.plan.action).toBe('create');
    expect(broker.puts).toEqual([
      {
        path: '/api/policies/%2F/audit.events.ingest.delayed-retry',
        body: {
          pattern: '^audit\\.events\\.ingest$',
          definition: approved,
          priority: 10,
          'apply-to': 'quorum_queues',
        },
      },
    ]);
    expect(capture.records.map((record) => record.result)).toEqual(['pending', 'applied']);
    expect(capture.records[0]).toMatchObject({
      action: 'apply',
      mode: 'init',
      vhost: '/',
      policyName: 'audit.events.ingest.delayed-retry',
      previousDefinition: null,
      resultingDefinition: approved,
    });
    expect(capture.records[1]?.previousDefinition).toBeNull();
    expect(capture.records[1]?.resultingDefinition).toEqual(approved);
  });

  it('merges one allowlisted policy, preserving existing keys and metadata', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [
      policy('allowlisted', {
        pattern: '^audit\\.events\\.ingest$',
        priority: 7,
        'apply-to': 'queues',
        definition: { 'max-length': 100000, 'custom-key': 'keep' },
      }),
    ];
    broker.queue = queueView({ policy: 'allowlisted', effective_policy_definition: { 'max-length': 100000, 'custom-key': 'keep' } });
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal, {
      mode: 'existing',
      approvalReference: 'AUDIT-REF',
      ownershipAllowlist: ['allowlisted'],
    });

    const result = await service.apply();

    expect(result.plan.action).toBe('merge');
    expect(broker.puts[0]?.body).toEqual({
      pattern: '^audit\\.events\\.ingest$',
      definition: { 'max-length': 100000, 'custom-key': 'keep', ...approved },
      priority: 7,
      'apply-to': 'queues',
    });
    expect(capture.records[1]).toMatchObject({
      result: 'applied',
      approvalReference: 'AUDIT-REF',
    });
  });

  it('does not PUT when the approved keys are already exact', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('allowlisted')];
    broker.queue = queueView({ policy: 'allowlisted', effective_policy_definition: approved });
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal, {
      mode: 'existing',
      approvalReference: 'AUDIT-REF',
      ownershipAllowlist: ['allowlisted'],
    });

    const result = await service.apply();

    expect(result.plan.action).toBe('unchanged');
    expect(broker.puts).toEqual([]);
    expect(capture.records.map((record) => record.result)).toEqual(['pending', 'unchanged']);
  });

  it.each([
    ['one', { policy: 'one' }],
    ['undef', { policy: undefined }],
  ])('audits a planning conflict and performs no mutation (selected %s)', async (_label, queueOptions) => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('one'), policy('two')];
    broker.queue = queueView(queueOptions);
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/Multiple regular policies|selected policy/);
    expect(broker.puts).toEqual([]);
    expect(capture.records).toHaveLength(1);
    expect(capture.records[0]?.result).toBe('conflict');
    expect(capture.records[0]?.resultingDefinition).toBeNull();
  });

  it('records a conflict whose selected policy is not in the enumeration', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('one'), policy('two')];
    broker.queue = queueView({ policy: 'missing' });
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/selected policy missing/);
    expect(capture.records[0]?.previousDefinition).toBeNull();
  });

  it('records a conflict reason from a non-Error throw', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);
    await (
      service as unknown as { appendConflict(snapshot: unknown, error: unknown): Promise<void> }
    ).appendConflict(await service.fetchSnapshot(), 'conflict-string');
    expect(capture.records[0]?.reason).toBe('conflict-string');
  });

  it('records a failed outcome when post-apply verification never converges', async () => {
    const broker = new FakeBroker();
    broker.ignoreQueuePolicyUpdate = true;
    const capture = fakeJournal();
    const { service, sleep } = build(broker, capture.journal, {}, 2);

    await expect(service.apply()).rejects.toThrow(/selected policy/);
    expect(broker.puts).toHaveLength(1);
    expect(capture.records.map((record) => record.result)).toEqual(['pending', 'failed']);
    expect(sleep.sleep).toHaveBeenCalledOnce();
    expect(capture.records[1]?.reason).toMatch(/selected policy/);
  });

  it('records a failed outcome for an unchanged policy that does not verify', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('allowlisted')];
    broker.queue = queueView({ policy: 'allowlisted', effective_policy_definition: { 'delayed-retry-type': 'failed' } });
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal, {
      mode: 'existing',
      approvalReference: 'AUDIT-REF',
      ownershipAllowlist: ['allowlisted'],
    });

    await expect(service.apply()).rejects.toThrow(/differs on/);
    expect(broker.puts).toEqual([]);
    expect(capture.records.map((record) => record.result)).toEqual(['pending', 'failed']);
  });

  it('records a failed audit when the initial broker read fails', async () => {
    const broker = new FakeBroker();
    broker.failQueueReadAt = 1;
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/queue read failed/);
    expect(broker.puts).toEqual([]);
    expect(capture.records).toHaveLength(1);
    expect(capture.records[0]).toMatchObject({
      result: 'failed',
      previousDefinition: null,
      resultingDefinition: null,
    });
  });

  it('surfaces an error without mutating when the pending audit record fails', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal(1);
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/journal unavailable/);
    expect(broker.puts).toEqual([]);
  });

  it('records a failed outcome and rethrows when the policy PUT fails', async () => {
    const broker = new FakeBroker();
    broker.failPut = true;
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/policy PUT failed/);
    expect(broker.puts).toHaveLength(1);
    expect(capture.records.map((record) => record.result)).toEqual(['pending', 'failed']);
    expect(capture.records[1]?.reason).toContain('policy PUT failed');
    expect(capture.records[1]?.reason).toContain('policy not observed');
  });

  it('records the observed applied definition when the PUT succeeded but threw', async () => {
    const broker = new FakeBroker();
    broker.failPut = true;
    broker.applyPutOnFailure = true;
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/policy PUT failed/);
    expect(capture.records.map((record) => record.result)).toEqual(['pending', 'failed']);
    expect(capture.records[1]?.resultingDefinition).toEqual(approved);
    expect(capture.records[1]?.reason).toContain('policy present');
  });

  it('throws an incomplete-audit error when the PUT failure record also fails', async () => {
    const broker = new FakeBroker();
    broker.failPut = true;
    const capture = fakeJournal(2);
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/re-read the broker state/);
    expect(broker.puts).toHaveLength(1);
    expect(capture.records.map((record) => record.result)).toEqual(['pending']);
  });

  it('fails fast when a concurrent policy metadata change is observed', async () => {
    const broker = new FakeBroker();
    broker.putPriorityOverride = 1;
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/priority 1 does not match the expected 10/);
    expect(broker.puts).toHaveLength(1);
    expect(capture.records.map((record) => record.result)).toEqual(['pending', 'failed']);
    expect(capture.records[1]?.resultingDefinition).toEqual(approved);
    expect(capture.records[1]?.reason).toContain('applied but verification failed; policy present');
  });

  it('throws an incomplete-audit error without repeating the mutation when the outcome record fails', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal(2);
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toBeInstanceOf(PolicyAuditIncompleteError);
    expect(broker.puts).toHaveLength(1);
    expect(capture.records.map((record) => record.result)).toEqual(['pending']);
    expect(broker.queueReads).toBe(3);
  });

  it('still signals incomplete audit when the state re-read also fails', async () => {
    const broker = new FakeBroker();
    broker.failQueueReadAt = 3;
    const capture = fakeJournal(2);
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toBeInstanceOf(PolicyAuditIncompleteError);
    expect(broker.puts).toHaveLength(1);
  });

  it('records an unknown broker state when a PUT failure cannot be re-read', async () => {
    const broker = new FakeBroker();
    broker.failPut = true;
    broker.failQueueReadAt = 2;
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/policy PUT failed/);
    expect(capture.records[1]?.reason).toContain('broker state unknown');
  });

  it('throws an incomplete-audit error when the initial state and its audit record fail', async () => {
    const broker = new FakeBroker();
    broker.failQueueReadAt = 1;
    const capture = fakeJournal(1);
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/initial broker state could not be read/);
  });

  it('throws an incomplete-audit error when a verification failure cannot be audited', async () => {
    const broker = new FakeBroker();
    broker.putPriorityOverride = 1;
    const capture = fakeJournal(2);
    const { service } = build(broker, capture.journal);

    await expect(service.apply()).rejects.toThrow(/verification failed .*audit record could not be written/);
    expect(broker.puts).toHaveLength(1);
  });

  it('records a failure reason from a non-Error throw', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);
    await (
      service as unknown as {
        appendFailure(plan: { previousDefinition: null; policyName: string }, error: unknown): Promise<void>;
      }
    ).appendFailure({ previousDefinition: null, policyName: 'p' }, 'failure-string');
    expect(capture.records[0]?.reason).toBe('failure-string');
  });
});

describe('PolicyService.verify', () => {
  it('verifies read-only and audits the verified definition', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('allowlisted')];
    broker.queue = queueView({ policy: 'allowlisted', effective_policy_definition: approved });
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal, {
      ownershipAllowlist: ['allowlisted'],
    });

    const result = await service.verify();

    expect(result.policyName).toBe('allowlisted');
    expect(broker.puts).toEqual([]);
    expect(capture.records).toEqual([
      {
        action: 'verify',
        mode: 'init',
        vhost: '/',
        policyName: 'allowlisted',
        previousDefinition: approved,
        resultingDefinition: approved,
        result: 'verified',
      },
    ]);
  });

  it('retries a bounded number of times before succeeding', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('allowlisted')];
    const stale = queueView({ policy: 'allowlisted', effective_policy_definition: { ...approved, extra: true } });
    const good = queueView({ policy: 'allowlisted', effective_policy_definition: approved });
    broker.onQueueRead = (count) => (count === 1 ? stale : good);
    const capture = fakeJournal();
    const { service, sleep } = build(
      broker,
      capture.journal,
      { ownershipAllowlist: ['allowlisted'] },
      2,
    );

    const result = await service.verify();

    expect(result.policyName).toBe('allowlisted');
    expect(sleep.sleep).toHaveBeenCalledOnce();
    expect(sleep.sleep).toHaveBeenCalledWith(5);
    expect(capture.records.map((record) => record.result)).toEqual(['verified']);
  });

  it('audits and throws after exhausting the verification attempts', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('allowlisted')];
    broker.queue = queueView({ policy: 'allowlisted', effective_policy_definition: { ...approved, extra: true } });
    const capture = fakeJournal();
    const { service, sleep } = build(
      broker,
      capture.journal,
      { ownershipAllowlist: ['allowlisted'] },
      2,
    );

    await expect(service.verify()).rejects.toThrow(/differs on/);
    expect(sleep.sleep).toHaveBeenCalledOnce();
    expect(capture.records[0]).toMatchObject({ result: 'failed', resultingDefinition: null });
    expect(capture.records[0]?.reason).toMatch(/differs on/);
  });

  it('fails fast on a missing policy with no candidate', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal();
    const { service, sleep } = build(broker, capture.journal);

    await expect(service.verify()).rejects.toThrow(/observed 0/);
    expect(sleep.sleep).not.toHaveBeenCalled();
    expect(capture.records[0]?.result).toBe('failed');
  });

  it('fails fast on a deterministic multiple-policy conflict', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('one'), policy('two')];
    broker.queue = queueView({ policy: 'one', effective_policy_definition: approved });
    const capture = fakeJournal();
    const { service, sleep } = build(broker, capture.journal, {}, 10);

    await expect(service.verify()).rejects.toThrow(/observed 2/);
    expect(sleep.sleep).not.toHaveBeenCalled();
    expect(capture.records[0]?.result).toBe('failed');
  });

  it('verifies using the matching policy metadata when no expectation is supplied', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [
      policy('allowlisted', {
        pattern: '^audit\\.events\\.ingest$',
        priority: 7,
        'apply-to': 'queues',
      }),
    ];
    broker.queue = queueView({ policy: 'allowlisted', effective_policy_definition: approved });
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal, {
      ownershipAllowlist: ['allowlisted'],
    });

    await expect(service.verify()).resolves.toMatchObject({ policyName: 'allowlisted' });
  });

  it('throws an incomplete-audit error when a failed verification cannot be audited', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal(1);
    const { service } = build(broker, capture.journal);

    await expect(service.verify()).rejects.toThrow(
      /Verification failed .*observed 0.*audit record could not be written/,
    );
  });

  it('throws an incomplete-audit error when a successful verification cannot be audited', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('audit.events.ingest.delayed-retry')];
    broker.queue = queueView({
      policy: 'audit.events.ingest.delayed-retry',
      effective_policy_definition: approved,
    });
    const capture = fakeJournal(1);
    const { service } = build(broker, capture.journal);

    await expect(service.verify()).rejects.toThrow(
      /Verification succeeded .*audit record could not be written/,
    );
  });

  it('clamps a non-positive attempt count and a negative delay', async () => {
    const broker = new FakeBroker();
    const capture = fakeJournal();
    const sleep = sleeper();
    const service = new PolicyService({
      client: broker,
      config: config(),
      journal: capture.journal,
      sleeper: sleep,
      verificationAttempts: 0,
      verificationDelayMs: -10,
    });

    await expect(service.verify()).rejects.toThrow(/observed 0/);
    expect(sleep.sleep).not.toHaveBeenCalled();
  });

  it('uses the default attempt count and delay', async () => {
    const broker = new FakeBroker();
    broker.regularPolicies = [policy('allowlisted')];
    broker.queue = queueView({
      policy: 'allowlisted',
      effective_policy_definition: { ...approved, extra: true },
    });
    const capture = fakeJournal();
    const sleep = sleeper();
    const service = new PolicyService({
      client: broker,
      config: config({ ownershipAllowlist: ['allowlisted'] }),
      journal: capture.journal,
      sleeper: sleep,
    });

    await expect(service.verify()).rejects.toThrow(/differs on/);
    expect(sleep.sleep).toHaveBeenCalledTimes(29);
    expect(sleep.sleep).toHaveBeenCalledWith(1000);
  });
});

describe('PolicyService.fetchSnapshot', () => {
  it('paginates queue enumeration so blast-radius checks see every queue', async () => {
    const broker = new FakeBroker();
    broker.queues = Array.from({ length: 101 }, (_unused, index) => ({
      name: `queue-${index}`,
    }));
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    const snapshot = await service.fetchSnapshot();

    expect(snapshot.allQueueNames).toHaveLength(102);
    expect(snapshot.allQueueNames).toContain('queue-100');
    expect(snapshot.allQueueNames).toContain(queue);
    expect(broker.gets.filter((path) => path.includes('page='))).toHaveLength(2);
  });

  it('accepts an array-shaped queue page from the management API', async () => {
    const broker = new FakeBroker();
    broker.queuePageAsObject = false;
    broker.queues = [{ name: queue }, { name: 'audit.events.other' }];
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    const snapshot = await service.fetchSnapshot();

    expect(snapshot.allQueueNames).toEqual([queue, 'audit.events.other']);
  });

  it('defaults missing lists and adds the ingest queue when the listing omits it', async () => {
    for (const queues of [undefined, []] as const) {
      const broker = new FakeBroker();
      broker.regularPolicies = undefined;
      broker.operatorPolicies = undefined;
      broker.queues = queues === undefined ? undefined : [];
      const capture = fakeJournal();
      const { service } = build(broker, capture.journal);

      const snapshot = await service.fetchSnapshot();

      expect(snapshot.regularPolicies).toEqual([]);
      expect(snapshot.operatorPolicies).toEqual([]);
      expect(snapshot.allQueueNames).toEqual([queue]);
    }
  });

  it('fails clearly when the ingest queue is missing', async () => {
    const broker = new FakeBroker();
    broker.queue = undefined;
    const capture = fakeJournal();
    const { service } = build(broker, capture.journal);

    await expect(service.fetchSnapshot()).rejects.toThrow(/Queue audit.events.ingest does not exist/);
  });
});

describe('describeError', () => {
  it('returns the Error message or the string form', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
    expect(describeError('boom')).toBe('boom');
  });
});

describe('createPolicyService', () => {
  it('builds a real service from operator configuration', () => {
    expect(createPolicyService(config())).toBeInstanceOf(PolicyService);
  });
});
