import { describe, expect, it } from 'vitest';
import type { PolicyOperatorConfig } from './policy-config.js';
import {
  assertPolicyBlastRadiusApproved,
  definitionsEqual,
  isSupportedPattern,
  planPolicyInstall,
  policyTargetsQueue,
  verifyPolicySnapshot,
  type PolicySnapshot,
  type QueuePolicyView,
  type RegularPolicyView,
} from './policy.js';

const queue = 'audit.events.ingest';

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

const approved = {
  'delayed-retry-type': 'failed',
  'delayed-retry-min': 1000,
  'delayed-retry-max': 30000,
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

function snapshot(overrides: Partial<PolicySnapshot> = {}): PolicySnapshot {
  return {
    regularPolicies: [],
    operatorPolicies: [],
    queue: queueView(),
    allQueueNames: [queue, 'audit.events.other'],
    ...overrides,
  };
}

describe('isSupportedPattern', () => {
  it.each([
    '^audit\\.events\\.ingest$',
    'audit.*',
    '^a.b$',
    'a-b_c/d e',
    'a\\\\b',
    '',
    '^',
    '$',
  ])('accepts the conservative pattern %j', (pattern) => {
    expect(isSupportedPattern(pattern)).toBe(true);
  });

  it.each(['a*b', 'a+b', 'a?b', '(a)', '[a]', '{a}', 'a|b', '\\d', 'trailing\\'])(
    'rejects the unsupported pattern %j',
    (pattern) => {
      expect(isSupportedPattern(pattern)).toBe(false);
    },
  );
});

describe('policyTargetsQueue', () => {
  it('matches quorum and generic queue policies', () => {
    expect(policyTargetsQueue(policy('a'), queue)).toBe(true);
    expect(policyTargetsQueue(policy('a', { 'apply-to': 'queues' }), queue)).toBe(true);
  });

  it.each(['classic_queues', 'streams', 'exchanges'])(
    'does not target a quorum ingest queue for apply-to %s',
    (applyTo) => {
      expect(policyTargetsQueue(policy('a', { 'apply-to': applyTo }), queue)).toBe(false);
    },
  );

  it('skips pattern evaluation when the apply-to cannot include the queue', () => {
    expect(
      policyTargetsQueue(policy('a', { 'apply-to': 'classic_queues', pattern: '[unsupported' }), queue),
    ).toBe(false);
  });

  it('stops on an unknown apply-to only when the pattern matches', () => {
    expect(() =>
      policyTargetsQueue(policy('a', { 'apply-to': 'mystery' }), queue),
    ).toThrow(/unknown apply-to/);
    expect(policyTargetsQueue(policy('a', { 'apply-to': 'mystery', pattern: '^other$' }), queue)).toBe(
      false,
    );
  });

  it('stops on an unsupported pattern and returns false for a non-match', () => {
    expect(() =>
      policyTargetsQueue(policy('a', { pattern: '^audit\\.events\\.(ingest)$' }), queue),
    ).toThrow(/cannot be proven equivalent/);
    expect(policyTargetsQueue(policy('a', { pattern: '^other$' }), queue)).toBe(false);
  });
});

describe('planPolicyInstall', () => {
  it('creates the narrow managed policy when nothing matches', () => {
    const plan = planPolicyInstall(snapshot(), config());
    expect(plan).toEqual({
      action: 'create',
      policyName: 'audit.events.ingest.delayed-retry',
      pattern: '^audit\\.events\\.ingest$',
      priority: 10,
      applyTo: 'quorum_queues',
      definition: { ...approved },
      previousDefinition: null,
    });
  });

  it('creates in existing mode when the approval reference is present', () => {
    const plan = planPolicyInstall(
      snapshot(),
      config({ mode: 'existing', approvalReference: 'AUDIT-REF' }),
    );
    expect(plan.action).toBe('create');
  });

  it('requires approval in existing mode even when creating a new policy', () => {
    expect(() =>
      planPolicyInstall(snapshot(), config({ mode: 'existing' })),
    ).toThrow(/owner approval reference/);
  });

  it('stops when the managed pattern is broad in init mode', () => {
    expect(() =>
      planPolicyInstall(snapshot(), config({ managedPattern: '.*' })),
    ).toThrow(/managed policy pattern also matches/);
  });

  it('allows a broad managed pattern in existing mode only with approved queues', () => {
    const plan = planPolicyInstall(
      snapshot(),
      config({
        mode: 'existing',
        approvalReference: 'AUDIT-REF',
        managedPattern: '.*',
        approvedQueues: ['audit.events.other'],
      }),
    );
    expect(plan.action).toBe('create');

    expect(() =>
      planPolicyInstall(
        snapshot(),
        config({
          mode: 'existing',
          approvalReference: 'AUDIT-REF',
          managedPattern: '.*',
          approvedQueues: [],
        }),
      ),
    ).toThrow(/not covered by the approval reference/);
  });

  it('ignores non-matching, classic and empty-pattern policies', () => {
    const plan = planPolicyInstall(
      snapshot({
        regularPolicies: [
          policy('other', { pattern: '^other$' }),
          policy('classic', { 'apply-to': 'classic_queues' }),
        ],
        queue: queueView({ policy: '' }),
      }),
      config(),
    );
    expect(plan.action).toBe('create');
  });

  it('treats a null selected policy as no selection', () => {
    const plan = planPolicyInstall(
      snapshot({ queue: queueView({ policy: null }) }),
      config(),
    );
    expect(plan.action).toBe('create');
  });

  it('stops when more than one regular policy matches', () => {
    expect(() =>
      planPolicyInstall(
        snapshot({ regularPolicies: [policy('one'), policy('two')] }),
        config(),
      ),
    ).toThrow(/Multiple regular policies match .*one, two/);
  });

  it('stops on managed-name collision with a non-matching policy', () => {
    expect(() =>
      planPolicyInstall(
        snapshot({
          regularPolicies: [
            policy('audit.events.ingest.delayed-retry', { pattern: '^other$' }),
          ],
        }),
        config(),
      ),
    ).toThrow(/already uses the managed policy name/);
  });

  it('stops when the selected policy is not among the matches', () => {
    expect(() =>
      planPolicyInstall(snapshot({ queue: queueView({ policy: 'selected' }) }), config()),
    ).toThrow(/selected policy selected/);
  });

  it('stops on an unknown apply-to or unsupported regular pattern', () => {
    expect(() =>
      planPolicyInstall(
        snapshot({ regularPolicies: [policy('unknown', { 'apply-to': 'mystery' })] }),
        config(),
      ),
    ).toThrow(/unknown apply-to/);
    expect(() =>
      planPolicyInstall(
        snapshot({ regularPolicies: [policy('regex', { pattern: '^audit\\.(events)$' })] }),
        config(),
      ),
    ).toThrow(/cannot be proven equivalent/);
  });

  it('stops an init run when one policy already matches', () => {
    expect(() =>
      planPolicyInstall(snapshot({ regularPolicies: [policy('existing')] }), config()),
    ).toThrow(/use apply existing/);
  });

  it('stops on unapproved ownership', () => {
    expect(() =>
      planPolicyInstall(
        snapshot({ regularPolicies: [policy('other')] }),
        config({ mode: 'existing', approvalReference: 'AUDIT-REF', ownershipAllowlist: [] }),
      ),
    ).toThrow(/not in the operator-approved ownership allowlist/);
  });

  it('stops when approval is missing after ownership passes', () => {
    expect(() =>
      planPolicyInstall(
        snapshot({ regularPolicies: [policy('allowlisted')] }),
        config({ mode: 'existing', ownershipAllowlist: ['allowlisted'] }),
      ),
    ).toThrow(/requires an owner approval reference/);
  });

  it('merges one allowlisted policy and preserves every existing key', () => {
    const existing = policy('allowlisted', {
      pattern: '^audit\\.events\\.ingest$',
      priority: 7,
      'apply-to': 'queues',
      definition: {
        'max-length': 100000,
        'max-length-bytes': 104857600,
        'dead-letter-exchange': 'audit.events.dlx',
        'dead-letter-routing-key': 'audit.event.v1.dlq',
        'dead-letter-strategy': 'at-least-once',
        overflow: 'reject-publish',
        'delivery-limit': 20,
        'custom-key': 'keep',
      },
    });
    const plan = planPolicyInstall(
      snapshot({
        regularPolicies: [existing],
        queue: queueView({ policy: 'allowlisted' }),
      }),
      config({
        mode: 'existing',
        approvalReference: 'AUDIT-REF',
        ownershipAllowlist: ['allowlisted'],
      }),
    );
    expect(plan.action).toBe('merge');
    expect(plan.policyName).toBe('allowlisted');
    expect(plan.pattern).toBe('^audit\\.events\\.ingest$');
    expect(plan.priority).toBe(7);
    expect(plan.applyTo).toBe('queues');
    expect(plan.definition).toEqual({
      ...existing.definition,
      ...approved,
    });
    expect(plan.previousDefinition).toEqual(existing.definition);
    expect(plan.previousDefinition).not.toBe(existing.definition);
  });

  it('owns the managed policy name without an allowlist', () => {
    const plan = planPolicyInstall(
      snapshot({
        regularPolicies: [
          policy('audit.events.ingest.delayed-retry', { definition: { 'custom-key': 'keep' } }),
        ],
      }),
      config({ mode: 'existing', approvalReference: 'AUDIT-REF' }),
    );
    expect(plan.action).toBe('merge');
    expect(plan.definition['custom-key']).toBe('keep');
  });

  it('stops on a partial or different delayed-retry key set', () => {
    expect(() =>
      planPolicyInstall(
        snapshot({
          regularPolicies: [
            policy('allowlisted', {
              definition: { 'delayed-retry-type': 'failed' },
            }),
          ],
        }),
        config({
          mode: 'existing',
          approvalReference: 'AUDIT-REF',
          ownershipAllowlist: ['allowlisted'],
        }),
      ),
    ).toThrow(/incomplete delayed-retry key set/);
    expect(() =>
      planPolicyInstall(
        snapshot({
          regularPolicies: [
            policy('allowlisted', {
              definition: { ...approved, 'delayed-retry-min': 2000 },
            }),
          ],
        }),
        config({
          mode: 'existing',
          approvalReference: 'AUDIT-REF',
          ownershipAllowlist: ['allowlisted'],
        }),
      ),
    ).toThrow(/different delayed-retry-min value/);
  });

  it('returns unchanged when the exact approved keys already exist', () => {
    const plan = planPolicyInstall(
      snapshot({ regularPolicies: [policy('allowlisted')] }),
      config({
        mode: 'existing',
        approvalReference: 'AUDIT-REF',
        ownershipAllowlist: ['allowlisted'],
      }),
    );
    expect(plan.action).toBe('unchanged');
    expect(plan.definition).toEqual(approved);
  });

  it('allows a broader pattern only when the approval covers every extra queue', () => {
    const broader = policy('allowlisted', {
      pattern: '^audit\\.events\\.',
      definition: { 'custom-key': 'keep' },
    });
    const base = snapshot({
      regularPolicies: [broader],
      allQueueNames: [queue, 'audit.events.other', 'audit.unrelated'],
    });
    const allowed = planPolicyInstall(
      base,
      config({
        mode: 'existing',
        approvalReference: 'AUDIT-REF',
        ownershipAllowlist: ['allowlisted'],
        approvedQueues: ['audit.events.other'],
      }),
    );
    expect(allowed.action).toBe('merge');

    expect(() =>
      planPolicyInstall(
        base,
        config({
          mode: 'existing',
          approvalReference: 'AUDIT-REF',
          ownershipAllowlist: ['allowlisted'],
          approvedQueues: [],
        }),
      ),
    ).toThrow(/not covered by the approval reference: audit.events.other/);
  });

  it('requires approval in the blast-radius helper when extra queues are approved', () => {
    const broader = policy('allowlisted', { pattern: '^audit\\.events\\.' });
    expect(() =>
      assertPolicyBlastRadiusApproved(
        broader,
        snapshot({
          regularPolicies: [broader],
          allQueueNames: [queue, 'audit.events.other'],
        }),
        config({ approvedQueues: ['audit.events.other'] }),
      ),
    ).toThrow(/requires an existing-broker approval reference/);
  });

  it('adds the ingest queue when the queue listing omits it', () => {
    const plan = planPolicyInstall(
      snapshot({
        regularPolicies: [policy('allowlisted', { pattern: '.*', definition: { 'custom-key': 'keep' } })],
        allQueueNames: ['audit.events.other'],
      }),
      config({
        mode: 'existing',
        approvalReference: 'AUDIT-REF',
        ownershipAllowlist: ['allowlisted'],
        approvedQueues: ['audit.events.other'],
      }),
    );
    expect(plan.action).toBe('merge');
  });

  it.each([
    ['delivery-limit', -1],
    ['delivery-limit', 0],
    ['delivery-limit', 1.5],
    ['delivery-limit', 21],
    ['max-length', 1],
    ['max-length-bytes', 1],
    ['dead-letter-exchange', 'other'],
    ['dead-letter-routing-key', 'other'],
    ['dead-letter-strategy', 'at-most-once'],
    ['overflow', 'drop-head'],
  ])('stops on the incompatible existing definition %s=%s', (key, value) => {
    expect(() =>
      planPolicyInstall(
        snapshot({
          regularPolicies: [policy('allowlisted', { definition: { [key]: value } })],
        }),
        config({
          mode: 'existing',
          approvalReference: 'AUDIT-REF',
          ownershipAllowlist: ['allowlisted'],
        }),
      ),
    ).toThrow();
  });

  it('stops on operator-policy delayed-retry, limit and override conflicts', () => {
    const base = snapshot();
    const existingConfig = config({
      mode: 'existing',
      approvalReference: 'AUDIT-REF',
      ownershipAllowlist: ['allowlisted'],
    });
    for (const definition of [
      { ...approved, 'delayed-retry-type': 'all' },
      { ...approved, 'delayed-retry-min': 2000 },
      { ...approved, 'delayed-retry-max': 40000 },
      { 'delivery-limit': -1 },
      { 'delivery-limit': 21 },
      { overflow: 'drop-head' },
      { 'max-length': 1 },
    ]) {
      expect(() =>
        planPolicyInstall(
          { ...base, operatorPolicies: [policy('operator', { definition })] },
          existingConfig,
        ),
      ).toThrow();
    }
  });

  it('ignores safe, non-matching and non-applicable operator policies', () => {
    const plan = planPolicyInstall(
      snapshot({
        regularPolicies: [policy('allowlisted')],
        operatorPolicies: [
          policy('safe', { definition: { 'delivery-limit': 20, ...approved } }),
          policy('empty', { definition: {} }),
          policy('classic', { 'apply-to': 'classic_queues', definition: { overflow: 'drop-head' } }),
          policy('other', { pattern: '^other$', definition: { 'delivery-limit': -1 } }),
        ],
      }),
      config({
        mode: 'existing',
        approvalReference: 'AUDIT-REF',
        ownershipAllowlist: ['allowlisted'],
      }),
    );
    expect(plan.action).toBe('unchanged');
  });

  it('stops on an unknown or unsupported operator policy pattern', () => {
    expect(() =>
      planPolicyInstall(
        snapshot({ operatorPolicies: [policy('operator', { 'apply-to': 'mystery' })] }),
        config(),
      ),
    ).toThrow(/unknown apply-to/);
    expect(() =>
      planPolicyInstall(
        snapshot({ operatorPolicies: [policy('operator', { pattern: '(x)' })] }),
        config(),
      ),
    ).toThrow(/cannot be proven equivalent/);
  });
});

describe('definitionsEqual', () => {
  it('compares nested objects independent of key order and arrays in order', () => {
    expect(definitionsEqual({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(definitionsEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(definitionsEqual({ a: 'x' }, { a: 'y' })).toBe(false);
  });
});

describe('verifyPolicySnapshot', () => {
  function verifiedSnapshot(overrides: Partial<PolicySnapshot> = {}): PolicySnapshot {
    return snapshot({
      regularPolicies: [policy('audit.events.ingest.delayed-retry')],
      queue: queueView({
        policy: 'audit.events.ingest.delayed-retry',
        effective_policy_definition: { ...approved },
      }),
      ...overrides,
    });
  }

  it('verifies the selected policy and exact effective definition', () => {
    const result = verifyPolicySnapshot(verifiedSnapshot(), config());
    expect(result).toEqual({
      policyName: 'audit.events.ingest.delayed-retry',
      effectiveDefinition: approved,
    });
    expect(
      verifyPolicySnapshot(verifiedSnapshot(), config(), {
        policyName: 'audit.events.ingest.delayed-retry',
        definition: { ...approved },
      }),
    ).toEqual(result);
  });

  it('rejects a non-durable or auto-delete queue', () => {
    expect(() =>
      verifyPolicySnapshot(verifiedSnapshot({ queue: queueView({ durable: false }) }), config()),
    ).toThrow(/not durable/);
    expect(() =>
      verifyPolicySnapshot(verifiedSnapshot({ queue: queueView({ auto_delete: true }) }), config()),
    ).toThrow(/not durable/);
  });

  it('requires a quorum queue by type or x-queue-type', () => {
    expect(
      verifyPolicySnapshot(
        verifiedSnapshot({
          queue: queueView({
            type: 'quorum',
            arguments: { ...queueArguments, 'x-queue-type': undefined },
            policy: 'audit.events.ingest.delayed-retry',
            effective_policy_definition: { ...approved },
          }),
        }),
        config(),
      ).policyName,
    ).toBe('audit.events.ingest.delayed-retry');
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({ queue: queueView({ type: 'classic' }) }),
        config(),
      ),
    ).toThrow(/not a quorum queue/);
  });

  it('rejects a selected policy that is neither managed nor allowlisted', () => {
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          regularPolicies: [policy('other')],
          queue: queueView({ policy: 'other', effective_policy_definition: { ...approved } }),
        }),
        config(),
      ),
    ).toThrow(/neither the managed policy nor in the ownership allowlist/);
  });

  it('rejects expected pattern, priority or apply-to metadata mismatches', () => {
    for (const expectation of [
      { policyName: 'audit.events.ingest.delayed-retry', definition: approved, pattern: '^other$' },
      { policyName: 'audit.events.ingest.delayed-retry', definition: approved, priority: 1 },
      { policyName: 'audit.events.ingest.delayed-retry', definition: approved, applyTo: 'queues' },
    ]) {
      expect(() =>
        verifyPolicySnapshot(verifiedSnapshot(), config(), expectation),
      ).toThrow(/does not match the expected/);
    }
  });

  it.each([undefined, -1, 0, 1.5, 19, 21])(
    'rejects the queue delivery limit %s',
    (value) => {
      expect(() =>
        verifyPolicySnapshot(
          verifiedSnapshot({
            queue: queueView({ arguments: { ...queueArguments, 'x-delivery-limit': value } }),
          }),
          config(),
        ),
      ).toThrow();
    },
  );

  it.each([
    ['x-dead-letter-exchange', 'wrong.dlx'],
    ['x-dead-letter-routing-key', 'wrong.routing'],
    ['x-dead-letter-strategy', 'at-most-once'],
    ['x-overflow', 'drop-head'],
    ['x-max-length', 1],
    ['x-max-length-bytes', 1],
  ])('rejects the queue safety argument %s=%s', (key, value) => {
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          queue: queueView({ arguments: { ...queueArguments, [key]: value } }),
        }),
        config(),
      ),
    ).toThrow(new RegExp(`argument ${key}`));
  });

  it('rejects zero or multiple matching policies', () => {
    expect(() =>
      verifyPolicySnapshot(verifiedSnapshot({ regularPolicies: [] }), config()),
    ).toThrow(/observed 0/);
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          regularPolicies: [
            policy('audit.events.ingest.delayed-retry', { pattern: '^other$' }),
          ],
        }),
        config(),
      ),
    ).toThrow(/observed 0/);
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          regularPolicies: [policy('one'), policy('two')],
        }),
        config(),
      ),
    ).toThrow(/observed 2/);
  });

  it('distinguishes a deterministic missing policy from a pending candidate', () => {
    try {
      verifyPolicySnapshot(verifiedSnapshot({ regularPolicies: [] }), config());
    } catch (error) {
      expect(error).toMatchObject({ code: 'missing_policy' });
    }
    try {
      verifyPolicySnapshot(
        verifiedSnapshot({
          regularPolicies: [
            policy('audit.events.ingest.delayed-retry', { pattern: '^other$' }),
          ],
        }),
        config(),
      );
    } catch (error) {
      expect(error).toMatchObject({ code: 'policy_match_count_zero' });
    }
    try {
      verifyPolicySnapshot(
        verifiedSnapshot({
          regularPolicies: [policy('allowlisted', { pattern: '^other$' })],
        }),
        config({ ownershipAllowlist: ['allowlisted'] }),
      );
    } catch (error) {
      expect(error).toMatchObject({ code: 'policy_match_count_zero' });
    }
  });

  it('rejects a missing or mismatched selected policy', () => {
    expect(() =>
      verifyPolicySnapshot(verifiedSnapshot({ queue: queueView() }), config()),
    ).toThrow(/<none>/);
    expect(() =>
      verifyPolicySnapshot(verifiedSnapshot({ queue: queueView({ policy: null }) }), config()),
    ).toThrow(/<none>/);
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({ queue: queueView({ policy: 'other', effective_policy_definition: approved }) }),
        config(),
      ),
    ).toThrow(/selected policy other/);
  });

  it('rejects a mismatch with the expected policy name', () => {
    expect(() =>
      verifyPolicySnapshot(verifiedSnapshot(), config(), {
        policyName: 'expected',
        definition: approved,
      }),
    ).toThrow(/Expected policy expected/);
  });

  it('rejects a missing or mismatched effective definition', () => {
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          queue: queueView({ policy: 'audit.events.ingest.delayed-retry' }),
        }),
        config(),
      ),
    ).toThrow(/no effective regular policy definition/);
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          queue: queueView({
            policy: 'audit.events.ingest.delayed-retry',
            effective_policy_definition: { ...approved, extra: true },
          }),
        }),
        config(),
      ),
    ).toThrow(/differs on: extra/);
  });

  it('rejects unsafe effective definitions and delayed-retry values', () => {
    for (const effective of [
      { ...approved, 'delivery-limit': 21 },
      { ...approved, 'max-length': 1 },
      { ...approved, 'delayed-retry-min': 2000 },
    ]) {
      expect(() =>
        verifyPolicySnapshot(
          verifiedSnapshot({
            queue: queueView({
              policy: 'audit.events.ingest.delayed-retry',
              effective_policy_definition: effective,
            }),
          }),
          config(),
        ),
      ).toThrow();
    }
  });

  it('rejects a delayed-retry value even when it matches the expected definition', () => {
    const effective = { ...approved, 'delayed-retry-min': 2000 };
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          queue: queueView({
            policy: 'audit.events.ingest.delayed-retry',
            effective_policy_definition: effective,
          }),
        }),
        config(),
        {
          policyName: 'audit.events.ingest.delayed-retry',
          definition: effective,
        },
      ),
    ).toThrow(/delayed-retry-min=2000/);
  });

  it('rejects unsafe operator policies and effective operator policies', () => {
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({ operatorPolicies: [policy('operator', { definition: { overflow: 'drop-head' } })] }),
        config(),
      ),
    ).toThrow(/Operator policy operator/);
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          operatorPolicies: [policy('operator', { definition: { ...approved, 'delayed-retry-type': 'all' } })],
        }),
        config(),
      ),
    ).toThrow(/overrides delayed-retry-type/);
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          queue: queueView({
            policy: 'audit.events.ingest.delayed-retry',
            effective_policy_definition: { ...approved },
            effective_operator_policy_definition: { 'delivery-limit': -1 },
          }),
        }),
        config(),
      ),
    ).toThrow(/Effective operator policy delivery-limit/);
    expect(() =>
      verifyPolicySnapshot(
        verifiedSnapshot({
          queue: queueView({
            policy: 'audit.events.ingest.delayed-retry',
            effective_policy_definition: { ...approved },
            effective_operator_policy_definition: { ...approved, 'delayed-retry-min': 2000 },
          }),
        }),
        config(),
      ),
    ).toThrow(/Effective operator policy overrides delayed-retry-min/);
  });

  it('accepts a safe effective operator policy', () => {
    expect(
      verifyPolicySnapshot(
        verifiedSnapshot({
          operatorPolicies: [
            policy('safe', { definition: { ...approved } }),
            policy('empty', { definition: {} }),
          ],
          queue: queueView({
            policy: 'audit.events.ingest.delayed-retry',
            effective_policy_definition: { ...approved },
            effective_operator_policy_definition: { 'delivery-limit': 20 },
          }),
        }),
        config(),
      ).policyName,
    ).toBe('audit.events.ingest.delayed-retry');
  });

  it('ignores a non-matching operator policy', () => {
    expect(
      verifyPolicySnapshot(
        verifiedSnapshot({
          operatorPolicies: [
            policy('classic', { 'apply-to': 'classic_queues', definition: { overflow: 'drop-head' } }),
          ],
        }),
        config(),
      ).policyName,
    ).toBe('audit.events.ingest.delayed-retry');
  });
});
