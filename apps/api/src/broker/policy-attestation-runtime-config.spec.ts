import { describe, expect, it } from 'vitest';
import {
  POLICY_ATTESTATION_PROBE_PLACEHOLDER_FINGERPRINT,
  buildPolicyAttestationConsumerConfig,
  buildPolicyAttestationProbeConfig,
  buildPolicyAttestationVerifierConfig,
} from './policy-attestation-runtime-config.js';

const repositoryRoot = '/tmp/opencode/policy-attestation-config-root';

function env(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    POLICY_ATTESTATION_SAME_UID: 'true',
    POLICY_ATTESTATION_ENVIRONMENT: 'test',
    POLICY_ATTESTATION_BROKER_CLUSTER: 'rabbit@test',
    POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: 'A'.repeat(64),
    POLICY_ATTESTATION_CHALLENGE_DIR: '/tmp/opencode/policy/challenges',
    POLICY_ATTESTATION_ATTESTATION_DIR: '/tmp/opencode/policy/attestations',
    POLICY_ATTESTATION_KEYRING_FILE: '/tmp/opencode/policy/keyring.json',
    POLICY_ATTESTATION_CONSUMER_STATE_FILE: '/tmp/opencode/policy/state.json',
    ...overrides,
  };
}

function verifierEnv(
  overrides: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv {
  return env({
    POLICY_ATTESTATION_PRIVATE_KEY_FILE: '/tmp/opencode/policy/private.pem',
    POLICY_ATTESTATION_SEQUENCE_FILE: '/tmp/opencode/policy/sequence.json',
    POLICY_ATTESTATION_LOCK_FILE: '/tmp/opencode/policy/verifier.lock',
    POLICY_ATTESTATION_KEY_ID: 'key-1',
    POLICY_ATTESTATION_MANAGEMENT_URL: 'http://127.0.0.1:15672',
    POLICY_ATTESTATION_MANAGEMENT_USER: 'policy-probe',
    POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'probe-password',
    ...overrides,
  });
}

function buildVerifier(overrides: Record<string, string | undefined> = {}) {
  return buildPolicyAttestationVerifierConfig(verifierEnv(overrides), {
    repositoryRoot,
  });
}

function buildConsumer(overrides: Record<string, string | undefined> = {}) {
  return buildPolicyAttestationConsumerConfig(env(overrides), { repositoryRoot });
}

describe('consumer configuration', () => {
  it('builds same-uid development defaults with no verifier material', () => {
    const config = buildConsumer();
    expect(config.role).toBe('consumer');
    expect(config.nodeEnv).toBe('test');
    expect(config.identity).toEqual({
      isolation: 'same-uid-development',
      sameUid: true,
      verifierUid: process.getuid?.(),
      consumerUid: process.getuid?.(),
    });
    expect(config.challengeDirectoryMode).toBe(0o700);
    expect(config.attestationDirectoryMode).toBe(0o700);
    expect(config.challengeDocumentMode).toBe(0o600);
    expect(config.attestationDocumentMode).toBe(0o600);
    expect(config.expected).toEqual({
      environment: 'test',
      brokerCluster: 'rabbit@test',
      vhost: '/',
      queue: 'audit.events.ingest',
      policyFingerprint: 'a'.repeat(64),
    });
    expect(config.replicaId).toBe('audit-consumer');
    expect(config.consumerStatePath).toBe('/tmp/opencode/policy/state.json');
    expect(config.timing.verifierIntervalMs).toBe(30_000);
    expect('privateKeyPath' in config).toBe(false);
    expect('probe' in config).toBe(false);
  });

  it('builds a distinct-uid production contract with explicit options', () => {
    const config = buildConsumer({
      NODE_ENV: 'production',
      POLICY_ATTESTATION_T14_DECISION_REFERENCE: 'owner-decision-record-1',
      POLICY_ATTESTATION_SAME_UID: 'false',
      POLICY_ATTESTATION_VERIFIER_UID: '1000',
      POLICY_ATTESTATION_CONSUMER_UID: '1001',
      POLICY_ATTESTATION_CHALLENGE_DIR_MODE: '2770',
      POLICY_ATTESTATION_ATTESTATION_DIR_MODE: '2750',
      POLICY_ATTESTATION_CHALLENGE_DOCUMENT_MODE: '0640',
      POLICY_ATTESTATION_ATTESTATION_DOCUMENT_MODE: '0644',
      POLICY_ATTESTATION_REPLICA_ID: 'replica-a',
      POLICY_ATTESTATION_VHOST: 'audit',
      POLICY_ATTESTATION_QUEUE: 'custom.events',
      POLICY_ATTESTATION_VERIFIER_INTERVAL_MS: '40000',
      POLICY_ATTESTATION_STARTUP_WAIT_MS: '120000',
    });
    expect(config.nodeEnv).toBe('production');
    expect(config.identity).toEqual({
      isolation: 'distinct-uid',
      sameUid: false,
      verifierUid: 1000,
      consumerUid: 1001,
    });
    expect(config.challengeDirectoryMode).toBe(0o2770);
    expect(config.attestationDirectoryMode).toBe(0o2750);
    expect(config.challengeDocumentMode).toBe(0o640);
    expect(config.attestationDocumentMode).toBe(0o644);
    expect(config.replicaId).toBe('replica-a');
    expect(config.expected.vhost).toBe('audit');
    expect(config.expected.queue).toBe('custom.events');
    expect(config.timing.verifierIntervalMs).toBe(40_000);
  });

  it('defaults to the distinct-uid modes when same-uid is disabled', () => {
    const config = buildConsumer({
      POLICY_ATTESTATION_SAME_UID: 'false',
      POLICY_ATTESTATION_VERIFIER_UID: '1000',
      POLICY_ATTESTATION_CONSUMER_UID: '1001',
    });
    expect(config.challengeDirectoryMode).toBe(0o2770);
    expect(config.attestationDirectoryMode).toBe(0o2750);
    expect(config.challengeDocumentMode).toBe(0o640);
    expect(config.attestationDocumentMode).toBe(0o640);
  });

  it('defaults same-uid mode to false when the flag is absent', () => {
    const config = buildConsumer({
      POLICY_ATTESTATION_SAME_UID: undefined,
      POLICY_ATTESTATION_VERIFIER_UID: '1000',
      POLICY_ATTESTATION_CONSUMER_UID: '1001',
    });
    expect(config.identity.sameUid).toBe(false);
    expect(config.identity.isolation).toBe('distinct-uid');
  });
});

describe('verifier configuration', () => {
  it('builds the verifier-only contract and read-only probe settings', () => {
    const config = buildVerifier({
      POLICY_ATTESTATION_AUDIT_FILE: '/tmp/opencode/policy/audit.jsonl',
      POLICY_ATTESTATION_MANAGED_POLICY_NAME: 'custom.policy',
      POLICY_ATTESTATION_MANAGED_PATTERN: '^custom\\.ingest$',
      POLICY_ATTESTATION_MANAGED_PRIORITY: '5',
      POLICY_ATTESTATION_DELAYED_RETRY_MIN: '2000',
      POLICY_ATTESTATION_DELAYED_RETRY_MAX: '60000',
      POLICY_ATTESTATION_DLX: 'custom.dlx',
      POLICY_ATTESTATION_DLQ_ROUTING_KEY: 'custom.dlq',
      POLICY_ATTESTATION_MAX_LENGTH: '10',
      POLICY_ATTESTATION_MAX_LENGTH_BYTES: '20',
      POLICY_ATTESTATION_OWNERSHIP_ALLOWLIST: 'a, b ,, c',
      POLICY_ATTESTATION_HEALTH_PORT: '4102',
    });
    expect(config.role).toBe('verifier');
    expect(config.privateKeyPath).toBe('/tmp/opencode/policy/private.pem');
    expect(config.verifierSequencePath).toBe('/tmp/opencode/policy/sequence.json');
    expect(config.verifierLockPath).toBe('/tmp/opencode/policy/verifier.lock');
    expect(config.auditFilePath).toBe('/tmp/opencode/policy/audit.jsonl');
    expect(config.keyId).toBe('key-1');
    expect(config.healthHost).toBe('127.0.0.1');
    expect(config.healthPort).toBe(4102);
    expect(config.probe).toMatchObject({
      mode: 'verify',
      managementUrl: 'http://127.0.0.1:15672',
      credentials: { username: 'policy-probe', password: 'probe-password' },
      vhost: '/',
      queue: 'audit.events.ingest',
      managedPolicyName: 'custom.policy',
      managedPattern: '^custom\\.ingest$',
      managedPriority: 5,
      delayedRetryType: 'failed',
      delayedRetryMinMs: 2000,
      delayedRetryMaxMs: 60000,
      deliveryLimit: 20,
      dlx: 'custom.dlx',
      dlqRoutingKey: 'custom.dlq',
      maxLength: 10,
      maxLengthBytes: 20,
      ownershipAllowlist: ['a', 'b', 'c'],
      approvedQueues: [],
      approvalReference: undefined,
      auditFilePath: '',
    });
  });

  it('omits an audit file and uses defaults when nothing is configured', () => {
    const config = buildVerifier();
    expect(config.auditFilePath).toBeUndefined();
    expect(config.healthPort).toBe(3102);
    expect(config.probe.managedPolicyName).toBe(
      'audit.events.ingest.delayed-retry',
    );
    expect(config.probe.managedPattern).toBe('^audit\\.events\\.ingest$');
    expect(config.probe.managedPriority).toBe(10);
    expect(config.probe.delayedRetryMinMs).toBe(1000);
    expect(config.probe.delayedRetryMaxMs).toBe(30000);
    expect(config.probe.dlx).toBe('audit.events.dlx');
    expect(config.probe.dlqRoutingKey).toBe('audit.event.v1.dlq');
    expect(config.probe.maxLength).toBe(100000);
    expect(config.probe.maxLengthBytes).toBe(104857600);
    expect(config.probe.ownershipAllowlist).toEqual([]);
  });
});

describe('probe bootstrap configuration', () => {
  function probeEnv(
    overrides: Record<string, string | undefined> = {},
  ): NodeJS.ProcessEnv {
    return {
      POLICY_ATTESTATION_ENVIRONMENT: 'development',
      POLICY_ATTESTATION_BROKER_CLUSTER: 'rabbit@local',
      POLICY_ATTESTATION_MANAGEMENT_URL: 'http://127.0.0.1:15672',
      POLICY_ATTESTATION_MANAGEMENT_USER: 'policy-probe',
      POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'probe-password',
      ...overrides,
    };
  }

  it('builds from only the probe keys, before identity and paths exist', () => {
    const config = buildPolicyAttestationProbeConfig(
      probeEnv({
        // Full-runtime-only values are absent or invalid on purpose: the probe
        // builder must not read them.
        NODE_ENV: undefined,
        POLICY_ATTESTATION_SAME_UID: 'not-a-boolean',
        POLICY_ATTESTATION_VERIFIER_UID: undefined,
        POLICY_ATTESTATION_CONSUMER_UID: undefined,
        POLICY_ATTESTATION_T14_DECISION_REFERENCE: undefined,
        POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: 'not-a-fingerprint',
        POLICY_ATTESTATION_CHALLENGE_DIR: 'relative/challenges',
        POLICY_ATTESTATION_ATTESTATION_DIR: '',
        POLICY_ATTESTATION_KEYRING_FILE: '/tmp/opencode/missing/keyring.json',
        POLICY_ATTESTATION_PRIVATE_KEY_FILE: '',
        POLICY_ATTESTATION_SEQUENCE_FILE: '',
        POLICY_ATTESTATION_LOCK_FILE: '',
        POLICY_ATTESTATION_CONSUMER_STATE_FILE: '',
        POLICY_ATTESTATION_HEALTH_PORT: '0',
      }),
    );
    expect(config.expected).toEqual({
      environment: 'development',
      brokerCluster: 'rabbit@local',
      vhost: '/',
      queue: 'audit.events.ingest',
      policyFingerprint: POLICY_ATTESTATION_PROBE_PLACEHOLDER_FINGERPRINT,
    });
    expect(config.probe).toMatchObject({
      mode: 'verify',
      managementUrl: 'http://127.0.0.1:15672',
      credentials: { username: 'policy-probe', password: 'probe-password' },
      vhost: '/',
      queue: 'audit.events.ingest',
      managedPolicyName: 'audit.events.ingest.delayed-retry',
      managedPriority: 10,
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
      auditFilePath: '',
    });
  });

  it('never uses a configured expected fingerprint in the probe binding', () => {
    const config = buildPolicyAttestationProbeConfig(
      probeEnv({
        POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: 'a'.repeat(64),
      }),
    );
    expect(config.expected.policyFingerprint).toBe(
      POLICY_ATTESTATION_PROBE_PLACEHOLDER_FINGERPRINT,
    );
    expect(config.probe.vhost).toBe('/');
  });

  it('accepts explicit vhost, queue and managed probe options', () => {
    const config = buildPolicyAttestationProbeConfig(
      probeEnv({
        POLICY_ATTESTATION_VHOST: 'audit',
        POLICY_ATTESTATION_QUEUE: 'custom.events',
        POLICY_ATTESTATION_MANAGED_POLICY_NAME: 'custom.policy',
        POLICY_ATTESTATION_MANAGED_PRIORITY: '0',
        POLICY_ATTESTATION_DELAYED_RETRY_MIN: '500',
        POLICY_ATTESTATION_DELAYED_RETRY_MAX: '5000',
        POLICY_ATTESTATION_OWNERSHIP_ALLOWLIST: 'one, two',
      }),
    );
    expect(config.expected.vhost).toBe('audit');
    expect(config.expected.queue).toBe('custom.events');
    expect(config.probe).toMatchObject({
      vhost: 'audit',
      queue: 'custom.events',
      managedPolicyName: 'custom.policy',
      managedPriority: 0,
      delayedRetryMinMs: 500,
      delayedRetryMaxMs: 5000,
      ownershipAllowlist: ['one', 'two'],
    });
  });

  it.each([
    [{ POLICY_ATTESTATION_ENVIRONMENT: undefined }, /POLICY_ATTESTATION_ENVIRONMENT/],
    [{ POLICY_ATTESTATION_ENVIRONMENT: '' }, /POLICY_ATTESTATION_ENVIRONMENT/],
    [{ POLICY_ATTESTATION_BROKER_CLUSTER: undefined }, /POLICY_ATTESTATION_BROKER_CLUSTER/],
    [{ POLICY_ATTESTATION_MANAGEMENT_URL: undefined }, /POLICY_ATTESTATION_MANAGEMENT_URL/],
    [
      { POLICY_ATTESTATION_MANAGEMENT_URL: 'ftp://127.0.0.1:15672' },
      /POLICY_ATTESTATION_MANAGEMENT_URL/,
    ],
    [{ POLICY_ATTESTATION_MANAGEMENT_USER: '' }, /POLICY_ATTESTATION_MANAGEMENT_USER/],
    [
      { POLICY_ATTESTATION_MANAGEMENT_PASSWORD: undefined },
      /POLICY_ATTESTATION_MANAGEMENT_PASSWORD/,
    ],
    [
      { POLICY_ATTESTATION_DELAYED_RETRY_TYPE: 'immediate' },
      /POLICY_ATTESTATION_DELAYED_RETRY_TYPE/,
    ],
    [
      {
        POLICY_ATTESTATION_DELAYED_RETRY_MIN: '5000',
        POLICY_ATTESTATION_DELAYED_RETRY_MAX: '1000',
      },
      /POLICY_ATTESTATION_DELAYED_RETRY_MAX/,
    ],
    [{ POLICY_ATTESTATION_DELIVERY_LIMIT: '19' }, /POLICY_ATTESTATION_DELIVERY_LIMIT/],
  ])('rejects invalid probe configuration %j', (overrides, pattern) => {
    expect(() =>
      buildPolicyAttestationProbeConfig(
        probeEnv(overrides as Record<string, string | undefined>),
      ),
    ).toThrow(pattern);
  });
});

describe('configuration validation', () => {
  it.each([
    [{ NODE_ENV: undefined }, /NODE_ENV/],
    [{ NODE_ENV: 'staging' }, /NODE_ENV/],
    [{ POLICY_ATTESTATION_SAME_UID: 'yes' }, /same_uid/i],
    [{ POLICY_ATTESTATION_ENVIRONMENT: '' }, /ENVIRONMENT/],
    [{ POLICY_ATTESTATION_BROKER_CLUSTER: '' }, /BROKER_CLUSTER/],
    [{ POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: 'xyz' }, /FINGERPRINT/],
    [{ POLICY_ATTESTATION_CHALLENGE_DIR: 'relative/path' }, /CHALLENGE_DIR/],
    [{ POLICY_ATTESTATION_CHALLENGE_DIR: `${repositoryRoot}/inside` }, /outside/],
    [{ POLICY_ATTESTATION_CHALLENGE_DIR: repositoryRoot }, /CHALLENGE_DIR/],
    [{ POLICY_ATTESTATION_CONSUMER_STATE_FILE: undefined }, /CONSUMER_STATE_FILE/],
    [{ POLICY_ATTESTATION_CHALLENGE_DIR_MODE: '0888' }, /CHALLENGE_DIR_MODE/],
    [{ POLICY_ATTESTATION_CHALLENGE_DIR_MODE: '0750' }, /CHALLENGE_DIR_MODE/],
    [{ POLICY_ATTESTATION_ATTESTATION_DIR_MODE: '2770' }, /ATTESTATION_DIR_MODE/],
    [{ POLICY_ATTESTATION_CHALLENGE_DOCUMENT_MODE: '0644' }, /CHALLENGE_DOCUMENT_MODE/],
    [{ POLICY_ATTESTATION_ATTESTATION_DOCUMENT_MODE: '0604' }, /ATTESTATION_DOCUMENT_MODE/],
    [{ POLICY_ATTESTATION_VERIFIER_INTERVAL_MS: '0' }, /VERIFIER_INTERVAL_MS/],
    [{ POLICY_ATTESTATION_WATCHDOG_MS: 'not-a-number' }, /WATCHDOG_MS/],
    [
      {
        POLICY_ATTESTATION_VERIFIER_INTERVAL_MS: '1000',
        POLICY_ATTESTATION_STARTUP_WAIT_MS: '500',
      },
      /timing/,
    ],
  ])('rejects invalid consumer configuration %j', (overrides, pattern) => {
    expect(() => buildConsumer(overrides as Record<string, string | undefined>)).toThrow(
      pattern,
    );
  });

  it('refuses same-uid mode in production', () => {
    expect(() =>
      buildConsumer({
        NODE_ENV: 'production',
        POLICY_ATTESTATION_T14_DECISION_REFERENCE: 'owner-decision-record-1',
        POLICY_ATTESTATION_SAME_UID: 'true',
      }),
    ).toThrow(/same-uid development mode is refused/);
  });

  it('refuses production until the T14 owner decision is recorded', () => {
    expect(() =>
      buildConsumer({
        NODE_ENV: 'production',
        POLICY_ATTESTATION_SAME_UID: 'false',
        POLICY_ATTESTATION_VERIFIER_UID: '1000',
        POLICY_ATTESTATION_CONSUMER_UID: '1001',
      }),
    ).toThrow(/T14_DECISION_REFERENCE/);
  });

  it('requires distinct uids when same-uid mode is disabled', () => {
    expect(() =>
      buildConsumer({
        POLICY_ATTESTATION_SAME_UID: 'false',
        POLICY_ATTESTATION_VERIFIER_UID: '1000',
        POLICY_ATTESTATION_CONSUMER_UID: '1000',
      }),
    ).toThrow(/must differ/);
    expect(() =>
      buildConsumer({ POLICY_ATTESTATION_SAME_UID: 'false' }),
    ).toThrow(/VERIFIER_UID/);
  });

  it('requires a uid source for same-uid development mode', () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'getuid');
    Object.defineProperty(process, 'getuid', {
      value: undefined,
      configurable: true,
    });
    try {
      expect(() => buildConsumer()).toThrow(/platform uid source/);
    } finally {
      if (descriptor !== undefined) {
        Object.defineProperty(process, 'getuid', descriptor);
      }
    }
  });

  it.each([
    [{ POLICY_ATTESTATION_PRIVATE_KEY_FILE: undefined }, /PRIVATE_KEY_FILE/],
    [{ POLICY_ATTESTATION_SEQUENCE_FILE: undefined }, /SEQUENCE_FILE/],
    [{ POLICY_ATTESTATION_LOCK_FILE: undefined }, /LOCK_FILE/],
    [{ POLICY_ATTESTATION_KEY_ID: '' }, /KEY_ID/],
    [{ POLICY_ATTESTATION_MANAGEMENT_URL: undefined }, /MANAGEMENT_URL/],
    [{ POLICY_ATTESTATION_MANAGEMENT_URL: 'ftp://127.0.0.1' }, /MANAGEMENT_URL/],
    [
      { POLICY_ATTESTATION_MANAGEMENT_URL: 'not a url' },
      /MANAGEMENT_URL/,
    ],
    [
      { POLICY_ATTESTATION_MANAGEMENT_URL: 'http://user:pass@127.0.0.1:15672' },
      /must not contain credentials/,
    ],
    [
      { POLICY_ATTESTATION_MANAGEMENT_URL: 'http://127.0.0.1:15672/?x=1' },
      /query string or fragment/,
    ],
    [{ POLICY_ATTESTATION_MANAGEMENT_USER: '' }, /MANAGEMENT_USER/],
    [{ POLICY_ATTESTATION_MANAGEMENT_PASSWORD: '' }, /MANAGEMENT_PASSWORD/],
    [{ POLICY_ATTESTATION_DELAYED_RETRY_TYPE: 'immediate' }, /DELAYED_RETRY_TYPE/],
    [
      {
        POLICY_ATTESTATION_DELAYED_RETRY_MIN: '5000',
        POLICY_ATTESTATION_DELAYED_RETRY_MAX: '1000',
      },
      /DELAYED_RETRY_MAX/,
    ],
    [{ POLICY_ATTESTATION_DELIVERY_LIMIT: '19' }, /DELIVERY_LIMIT/],
    [{ POLICY_ATTESTATION_HEALTH_HOST: '0.0.0.0' }, /HEALTH_HOST/],
    [{ POLICY_ATTESTATION_HEALTH_PORT: '70000' }, /HEALTH_PORT/],
    [{ POLICY_ATTESTATION_AUDIT_FILE: 'relative.jsonl' }, /AUDIT_FILE/],
  ])('rejects invalid verifier configuration %j', (overrides, pattern) => {
    expect(() => buildVerifier(overrides as Record<string, string | undefined>)).toThrow(
      pattern,
    );
  });

  it('does not echo secret values in error messages', () => {
    try {
      buildVerifier({
        POLICY_ATTESTATION_MANAGEMENT_USER: '',
        POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'super-secret-password',
      });
      throw new Error('expected a configuration error');
    } catch (error) {
      expect((error as Error).message).not.toContain('super-secret-password');
    }
  });
});
