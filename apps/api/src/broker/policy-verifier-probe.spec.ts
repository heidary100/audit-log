import { describe, expect, it, vi } from 'vitest';
import {
  PolicyProbeError,
  type PolicyBinding,
} from './policy-attestation.js';
import type { PolicyOperatorConfig } from './policy-config.js';
import {
  PolicyError,
  type PolicySnapshot,
  type QueuePolicyView,
  type RegularPolicyView,
} from './policy.js';
import type { ManagementClient } from './management-client.js';
import { PolicyService } from './policy-service.js';
import {
  computePolicyFingerprint,
  createReadOnlyPolicyProbe,
  observePolicyBinding,
} from './policy-verifier-probe.js';

const definition = {
  'delayed-retry-type': 'failed',
  'delayed-retry-min': 1_000,
  'delayed-retry-max': 30_000,
};

const policy: RegularPolicyView = {
  name: 'audit.events.ingest.delayed-retry',
  pattern: '^audit\\.events\\.ingest$',
  'apply-to': 'quorum_queues',
  priority: 10,
  definition,
};

const queue: QueuePolicyView = {
  name: 'audit.events.ingest',
  type: 'quorum',
  durable: true,
  auto_delete: false,
  arguments: {
    'x-queue-type': 'quorum',
    'x-delivery-limit': 20,
    'x-dead-letter-exchange': 'audit.events.dlx',
    'x-dead-letter-routing-key': 'audit.event.v1.dlq',
    'x-dead-letter-strategy': 'at-least-once',
    'x-overflow': 'reject-publish',
    'x-max-length': 100_000,
    'x-max-length-bytes': 104_857_600,
  },
  policy: policy.name,
  effective_policy_definition: definition,
};

const snapshot: PolicySnapshot = {
  regularPolicies: [policy],
  operatorPolicies: [],
  queue,
  allQueueNames: ['audit.events.ingest'],
};

const config: PolicyOperatorConfig = {
  mode: 'verify',
  managementUrl: 'http://127.0.0.1:15672',
  credentials: { username: 'probe', password: 'probe-password' },
  vhost: '/',
  queue: 'audit.events.ingest',
  managedPolicyName: policy.name,
  managedPattern: policy.pattern,
  managedPriority: 10,
  applyTo: 'quorum_queues',
  delayedRetryType: 'failed',
  delayedRetryMinMs: 1_000,
  delayedRetryMaxMs: 30_000,
  deliveryLimit: 20,
  dlx: 'audit.events.dlx',
  dlqRoutingKey: 'audit.event.v1.dlq',
  maxLength: 100_000,
  maxLengthBytes: 104_857_600,
  ownershipAllowlist: [],
  approvedQueues: [],
  approvalReference: undefined,
  auditFilePath: '',
};

const expected: PolicyBinding = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

function probe(service: { fetchSnapshot(): Promise<PolicySnapshot> }) {
  return createReadOnlyPolicyProbe({
    service,
    config,
    expected,
    expectedFingerprint: computePolicyFingerprint(definition),
  });
}

async function expectProbeReason(
  operation: () => Promise<unknown>,
  reason: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(PolicyProbeError);
    expect((error as PolicyProbeError).reason).toBe(reason);
    return;
  }
  throw new Error('expected a PolicyProbeError');
}

describe('policy fingerprint', () => {
  it('is canonical and changes with the definition', () => {
    const first = computePolicyFingerprint(definition);
    const reordered = computePolicyFingerprint({
      'delayed-retry-max': 30_000,
      'delayed-retry-type': 'failed',
      'delayed-retry-min': 1_000,
    });
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(reordered).toBe(first);
    expect(computePolicyFingerprint({ ...definition, 'delayed-retry-min': 1 })).not.toBe(
      first,
    );
  });
});

describe('read-only policy observation', () => {
  it('returns the observed binding, effective definition and fingerprint', async () => {
    const observed = await observePolicyBinding({
      service: { fetchSnapshot: async () => snapshot },
      config,
      expected,
    });
    expect(observed.fingerprint).toBe(computePolicyFingerprint(definition));
    expect(observed.effectiveDefinition).toEqual(definition);
    expect(observed.binding).toEqual({
      environment: expected.environment,
      brokerCluster: expected.brokerCluster,
      vhost: expected.vhost,
      queue: expected.queue,
      policyFingerprint: computePolicyFingerprint(definition),
    });
  });
});

describe('read-only policy probe', () => {
  it('observes the verified effective definition without mutating', async () => {
    const get = vi.fn(async (path: string) => {
      if (path.startsWith('/api/policies/')) {
        return [policy];
      }
      if (path.startsWith('/api/operator-policies/')) {
        return [];
      }
      if (path.includes('columns=name')) {
        return [{ name: 'audit.events.ingest' }];
      }
      return queue;
    });
    const put = vi.fn();
    const post = vi.fn();
    const deleteFn = vi.fn();
    const client: ManagementClient = {
      get: get as unknown as ManagementClient['get'],
      put,
      post,
      delete: deleteFn,
    };
    const service = new PolicyService({
      client,
      config,
      journal: { ensure: vi.fn(), append: vi.fn() } as never,
      sleeper: { sleep: vi.fn() },
    });

    const result = await probe(service)(
      {
        challengeId: '22222222-2222-4222-8222-222222222222',
        consumerInstanceId: '11111111-1111-4111-8111-111111111111',
        replicaId: 'replica-1',
        expected,
      },
    );

    expect(result).toEqual({
      environment: 'development',
      brokerCluster: 'rabbit@local',
      vhost: '/',
      queue: 'audit.events.ingest',
      policyFingerprint: computePolicyFingerprint(definition),
    });
    expect(get).toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(deleteFn).not.toHaveBeenCalled();
  });

  it('reports a fingerprint mismatch against the operator expectation', async () => {
    const service = {
      fetchSnapshot: async () => snapshot,
    };
    const configured = createReadOnlyPolicyProbe({
      service,
      config,
      expected,
      expectedFingerprint: 'b'.repeat(64),
    });
    await expectProbeReason(
      () =>
        configured({
          challengeId: '22222222-2222-4222-8222-222222222222',
          consumerInstanceId: '11111111-1111-4111-8111-111111111111',
          replicaId: 'replica-1',
          expected,
        }),
      'fingerprint_mismatch',
    );
  });

  it('maps a missing policy to a bounded probe failure', async () => {
    const service = {
      fetchSnapshot: async (): Promise<PolicySnapshot> => ({
        ...snapshot,
        regularPolicies: [],
        queue: { ...queue, policy: undefined, effective_policy_definition: undefined },
      }),
    };
    await expectProbeReason(
      () =>
        probe(service)({
          challengeId: '22222222-2222-4222-8222-222222222222',
          consumerInstanceId: '11111111-1111-4111-8111-111111111111',
          replicaId: 'replica-1',
          expected,
        }),
      'policy_missing',
    );
  });

  it('maps a mismatched effective policy to a bounded probe failure', async () => {
    const service = {
      fetchSnapshot: async (): Promise<PolicySnapshot> => ({
        ...snapshot,
        queue: {
          ...queue,
          effective_policy_definition: { ...definition, 'delayed-retry-min': 5 },
        },
      }),
    };
    await expectProbeReason(
      () =>
        probe(service)({
          challengeId: '22222222-2222-4222-8222-222222222222',
          consumerInstanceId: '11111111-1111-4111-8111-111111111111',
          replicaId: 'replica-1',
          expected,
        }),
      'policy_mismatch',
    );
  });

  it('maps fetch failures to bounded probe failures', async () => {
    await expectProbeReason(
      () =>
        probe({
          fetchSnapshot: async () => {
            throw new PolicyError('missing_queue', 'missing');
          },
        })({
          challengeId: '22222222-2222-4222-8222-222222222222',
          consumerInstanceId: '11111111-1111-4111-8111-111111111111',
          replicaId: 'replica-1',
          expected,
        }),
      'policy_missing',
    );
    await expectProbeReason(
      () =>
        probe({
          fetchSnapshot: async () => {
            throw new PolicyError('queue_durability', 'mismatch');
          },
        })({
          challengeId: '22222222-2222-4222-8222-222222222222',
          consumerInstanceId: '11111111-1111-4111-8111-111111111111',
          replicaId: 'replica-1',
          expected,
        }),
      'policy_mismatch',
    );
    await expectProbeReason(
      () =>
        probe({
          fetchSnapshot: async () => {
            throw new Error('ECONNREFUSED');
          },
        })({
          challengeId: '22222222-2222-4222-8222-222222222222',
          consumerInstanceId: '11111111-1111-4111-8111-111111111111',
          replicaId: 'replica-1',
          expected,
        }),
      'broker_unreachable',
    );
  });
});
