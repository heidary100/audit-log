import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { buildPolicyOperatorConfig } from './policy-config.js';

function env(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    RABBITMQ_POLICY_MANAGEMENT_URL: 'http://127.0.0.1:15672',
    RABBITMQ_POLICY_MANAGER_USER: 'audit-policy-manager',
    RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
    RABBITMQ_POLICY_AUDIT_FILE: '/tmp/opencode/audit-policy.jsonl',
    AMQP_BOOTSTRAP_URL: 'amqp://audit-bootstrap:bootstrap-password@127.0.0.1:5672',
    AMQP_PRODUCER_URL: 'amqp://audit-producer-dev:producer-password@127.0.0.1:5672',
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:consumer-password@127.0.0.1:5672',
    ...overrides,
  };
}

const repositoryRoot = '/tmp/opencode/policy-config-root';
const init = { mode: 'init' as const, repositoryRoot };

describe('buildPolicyOperatorConfig', () => {
  it('builds the approved defaults', () => {
    const result = buildPolicyOperatorConfig(env(), init);
    expect(result).toMatchObject({
      mode: 'init',
      managementUrl: 'http://127.0.0.1:15672',
      credentials: {
        username: 'audit-policy-manager',
        password: 'policy-manager-password',
      },
      vhost: '/',
      queue: 'audit.events.ingest',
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
      auditFilePath: '/tmp/opencode/audit-policy.jsonl',
    });
  });

  it('accepts explicit values and trims lists', () => {
    const result = buildPolicyOperatorConfig(
      env({
        RABBITMQ_POLICY_MANAGEMENT_URL: 'https://mgmt.example:15671/',
        RABBITMQ_VHOST: 'audit',
        RABBITMQ_EVENT_QUEUE: 'custom.ingest',
        RABBITMQ_POLICY_MANAGED_NAME: 'custom.policy',
        RABBITMQ_POLICY_MANAGED_PATTERN: '^custom\\.ingest$',
        RABBITMQ_POLICY_MANAGED_PRIORITY: '0',
        RABBITMQ_POLICY_DELAYED_RETRY_MIN: '500',
        RABBITMQ_POLICY_DELAYED_RETRY_MAX: '5000',
        RABBITMQ_DLX: 'custom.dlx',
        RABBITMQ_DLQ_ROUTING_KEY: 'custom.dlq.routing',
        RABBITMQ_MAX_LENGTH: '777',
        RABBITMQ_MAX_LENGTH_BYTES: '888',
        RABBITMQ_POLICY_OWNERSHIP_ALLOWLIST: 'one, two ,, three',
        RABBITMQ_POLICY_APPROVED_QUEUES: 'custom.one,custom.two',
        RABBITMQ_POLICY_APPROVAL_REFERENCE: 'AUDIT-approval',
      }),
      { mode: 'existing', repositoryRoot },
    );
    expect(result.managementUrl).toBe('https://mgmt.example:15671');
    expect(result.vhost).toBe('audit');
    expect(result.queue).toBe('custom.ingest');
    expect(result.managedPolicyName).toBe('custom.policy');
    expect(result.managedPattern).toBe('^custom\\.ingest$');
    expect(result.managedPriority).toBe(0);
    expect(result.delayedRetryMinMs).toBe(500);
    expect(result.delayedRetryMaxMs).toBe(5000);
    expect(result.dlx).toBe('custom.dlx');
    expect(result.dlqRoutingKey).toBe('custom.dlq.routing');
    expect(result.maxLength).toBe(777);
    expect(result.maxLengthBytes).toBe(888);
    expect(result.ownershipAllowlist).toEqual(['one', 'two', 'three']);
    expect(result.approvedQueues).toEqual(['custom.one', 'custom.two']);
    expect(result.approvalReference).toBe('AUDIT-approval');
  });

  it.each([
    'RABBITMQ_POLICY_MANAGEMENT_URL',
    'RABBITMQ_POLICY_MANAGER_USER',
    'RABBITMQ_POLICY_MANAGER_PASSWORD',
    'RABBITMQ_POLICY_AUDIT_FILE',
  ])('requires %s', (key) => {
    expect(() => buildPolicyOperatorConfig(env({ [key]: '' }), init)).toThrow(
      new RegExp(`${key} is required`),
    );
  });

  it.each(['not-a-url', 'ftp://mgmt.example'])(
    'rejects the management URL %s',
    (value) => {
      expect(() =>
        buildPolicyOperatorConfig(env({ RABBITMQ_POLICY_MANAGEMENT_URL: value }), init),
      ).toThrow(/RABBITMQ_POLICY_MANAGEMENT_URL must be (?:a valid |an )?HTTP or HTTPS URL/);
    },
  );

  it.each([
    'http://user:secret@127.0.0.1:15672',
    'http://user@127.0.0.1:15672',
    'http://127.0.0.1:15672?x=1',
    'http://127.0.0.1:15672#fragment',
  ])('rejects a management URL with userinfo, query or fragment: %s', (value) => {
    expect(() =>
      buildPolicyOperatorConfig(env({ RABBITMQ_POLICY_MANAGEMENT_URL: value }), init),
    ).toThrow(/must not contain/);
  });

  it('requires a dedicated credential distinct from the administrator', () => {
    expect(() =>
      buildPolicyOperatorConfig(
        env({
          RABBITMQ_DEFAULT_USER: 'audit-policy-manager',
        }),
        init,
      ),
    ).toThrow(/must be a dedicated account/);
    expect(() =>
      buildPolicyOperatorConfig(
        env({
          RABBITMQ_DEFAULT_PASS: 'policy-manager-password',
        }),
        init,
      ),
    ).toThrow(/must be a dedicated secret/);
  });

  it.each([
    ['AMQP_BOOTSTRAP_URL', { RABBITMQ_POLICY_MANAGER_USER: 'audit-bootstrap' }],
    ['AMQP_PRODUCER_URL', { RABBITMQ_POLICY_MANAGER_USER: 'audit-producer-dev' }],
    ['AMQP_CONSUMER_URL', { RABBITMQ_POLICY_MANAGER_USER: 'audit-consumer-dev' }],
    ['AMQP_BOOTSTRAP_URL', { RABBITMQ_POLICY_MANAGER_PASSWORD: 'bootstrap-password' }],
    ['AMQP_PRODUCER_URL', { RABBITMQ_POLICY_MANAGER_PASSWORD: 'producer-password' }],
    ['AMQP_CONSUMER_URL', { RABBITMQ_POLICY_MANAGER_PASSWORD: 'consumer-password' }],
  ])('rejects reuse of the %s credential', (key, overrides) => {
    expect(() => buildPolicyOperatorConfig(env(overrides), init)).toThrow(
      new RegExp(`not ${key}`),
    );
  });

  it.each([
    'http://audit-bootstrap:bootstrap-password@127.0.0.1:15672',
    'not-a-url',
  ])('ignores a non-AMQP or invalid credential source URL: %s', (url) => {
    expect(() =>
      buildPolicyOperatorConfig(env({ AMQP_BOOTSTRAP_URL: url }), init),
    ).not.toThrow();
  });

  it('requires the audit file to be outside the repository', () => {
    expect(() =>
      buildPolicyOperatorConfig(
        env({ RABBITMQ_POLICY_AUDIT_FILE: 'audit-policy.jsonl' }),
        init,
      ),
    ).toThrow(/must point outside the repository/);
    expect(() =>
      buildPolicyOperatorConfig(
        env({ RABBITMQ_POLICY_AUDIT_FILE: repositoryRoot }),
        init,
      ),
    ).toThrow(/must point outside the repository/);
  });

  it('resolves a relative audit path outside the repository', () => {
    const result = buildPolicyOperatorConfig(
      env({ RABBITMQ_POLICY_AUDIT_FILE: '../audit-policy.jsonl' }),
      init,
    );
    expect(result.auditFilePath).toBe('/tmp/opencode/audit-policy.jsonl');
  });

  it('resolves the audit parent realpath and rejects a symlink that escapes into the repository', () => {
    const root = mkdtempSync(join(tmpdir(), 'policy-config-symlink-'));
    const repository = join(root, 'repository');
    const inside = join(repository, 'inside');
    const outside = join(root, 'outside');
    mkdirSync(inside, { recursive: true });
    mkdirSync(outside, { recursive: true });
    try {
      symlinkSync(inside, join(outside, 'to-inside'));
      expect(() =>
        buildPolicyOperatorConfig(
          env({ RABBITMQ_POLICY_AUDIT_FILE: join(outside, 'to-inside', 'journal.jsonl') }),
          { mode: 'init', repositoryRoot: repository },
        ),
      ).toThrow(/outside the repository/);

      symlinkSync(outside, join(repository, 'to-outside'));
      const result = buildPolicyOperatorConfig(
        env({ RABBITMQ_POLICY_AUDIT_FILE: join(repository, 'to-outside', 'journal.jsonl') }),
        { mode: 'init', repositoryRoot: repository },
      );
      expect(result.auditFilePath).toBe(join(outside, 'journal.jsonl'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('requires the approval reference only for existing mode', () => {
    expect(() =>
      buildPolicyOperatorConfig(env(), { mode: 'existing', repositoryRoot }),
    ).toThrow(/RABBITMQ_POLICY_APPROVAL_REFERENCE is required/);
    expect(() =>
      buildPolicyOperatorConfig(env(), { mode: 'verify', repositoryRoot }),
    ).not.toThrow();
    expect(() =>
      buildPolicyOperatorConfig(env(), { mode: 'init', repositoryRoot }),
    ).not.toThrow();
  });

  it('rejects an unsupported delayed-retry type', () => {
    expect(() =>
      buildPolicyOperatorConfig(
        env({ RABBITMQ_POLICY_DELAYED_RETRY_TYPE: 'all' }),
        init,
      ),
    ).toThrow(/must be exactly failed/);
  });

  it.each(['0', '-1', '1.5', 'abc'])('rejects the delayed-retry minimum %s', (value) => {
    expect(() =>
      buildPolicyOperatorConfig(env({ RABBITMQ_POLICY_DELAYED_RETRY_MIN: value }), init),
    ).toThrow(/RABBITMQ_POLICY_DELAYED_RETRY_MIN must be an integer >= 1/);
  });

  it('rejects a maximum below the minimum', () => {
    expect(() =>
      buildPolicyOperatorConfig(
        env({
          RABBITMQ_POLICY_DELAYED_RETRY_MIN: '5000',
          RABBITMQ_POLICY_DELAYED_RETRY_MAX: '1000',
        }),
        init,
      ),
    ).toThrow(/RABBITMQ_POLICY_DELAYED_RETRY_MAX must be greater than or equal/);
  });

  it.each(['0', '-1', '1.5', '21'])('rejects the delivery limit %s', (value) => {
    expect(() =>
      buildPolicyOperatorConfig(env({ RABBITMQ_POLICY_DELIVERY_LIMIT: value }), init),
    ).toThrow(
      value === '21'
        ? /must be exactly 20/
        : /RABBITMQ_POLICY_DELIVERY_LIMIT must be an integer >= 1/,
    );
  });

  it.each(['-1', '1.5', 'abc'])('rejects the managed priority %s', (value) => {
    expect(() =>
      buildPolicyOperatorConfig(env({ RABBITMQ_POLICY_MANAGED_PRIORITY: value }), init),
    ).toThrow(/RABBITMQ_POLICY_MANAGED_PRIORITY must be an integer >= 0/);
  });

  it.each(['0', '-1', '1.5', 'abc'])('rejects the queue max length %s', (value) => {
    expect(() =>
      buildPolicyOperatorConfig(env({ RABBITMQ_MAX_LENGTH: value }), init),
    ).toThrow(/RABBITMQ_MAX_LENGTH must be an integer >= 1/);
  });

  it.each(['0', '-1', '1.5', 'abc'])('rejects the queue max length bytes %s', (value) => {
    expect(() =>
      buildPolicyOperatorConfig(env({ RABBITMQ_MAX_LENGTH_BYTES: value }), init),
    ).toThrow(/RABBITMQ_MAX_LENGTH_BYTES must be an integer >= 1/);
  });

  it('treats an empty optional value as the default', () => {
    const result = buildPolicyOperatorConfig(
      env({
        RABBITMQ_VHOST: '',
        RABBITMQ_EVENT_QUEUE: '',
        RABBITMQ_POLICY_MANAGED_NAME: '',
        RABBITMQ_POLICY_MANAGED_PATTERN: '',
        RABBITMQ_POLICY_DELAYED_RETRY_TYPE: '',
        RABBITMQ_POLICY_APPROVAL_REFERENCE: '',
        RABBITMQ_POLICY_OWNERSHIP_ALLOWLIST: '',
        RABBITMQ_POLICY_APPROVED_QUEUES: '',
      }),
      init,
    );
    expect(result.vhost).toBe('/');
    expect(result.queue).toBe('audit.events.ingest');
    expect(result.managedPolicyName).toBe('audit.events.ingest.delayed-retry');
    expect(result.managedPattern).toBe('^audit\\.events\\.ingest$');
    expect(result.delayedRetryType).toBe('failed');
    expect(result.approvalReference).toBeUndefined();
    expect(result.ownershipAllowlist).toEqual([]);
    expect(result.approvedQueues).toEqual([]);
  });
});
