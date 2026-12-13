import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, describe, expect, it } from 'vitest';
import { ConsumerAcceptanceState } from '../../src/broker/consumer-acceptance-state.js';
import { PolicyAuditJournal } from '../../src/broker/policy-audit.js';
import { PolicyProbeError, type PolicyBinding } from '../../src/broker/policy-attestation.js';
import { PolicyChallengeStore } from '../../src/broker/policy-challenge-store.js';
import type { PolicyOperatorConfig } from '../../src/broker/policy-config.js';
import type { PolicyAttestationVerifierConfig } from '../../src/broker/policy-attestation-runtime-config.js';
import { runPolicyAttestationGate } from '../../src/broker/policy-consumer-gate.js';
import { PolicyService } from '../../src/broker/policy-service.js';
import {
  PolicySequenceState,
  PolicyVerifierLock,
  type PolicyVerifierTimers,
} from '../../src/broker/policy-verifier-loop.js';
import { buildPolicyVerifierLoop } from '../../src/broker/policy-verifier-runtime.js';
import {
  computePolicyFingerprint,
  createReadOnlyPolicyProbe,
} from '../../src/broker/policy-verifier-probe.js';
import { loadDisposableEnvironment } from './guard.js';
import {
  createIngestTopology,
  createPolicy,
  deletePolicy,
  escapePattern,
  listPolicies,
  management,
  queueStats,
  unique,
  waitFor,
} from './helpers.js';

const env = loadDisposableEnvironment();
const admin = management(env);
const auditDirectory = mkdtempSync(join(tmpdir(), 'disposable-attestation-audit-'));

afterAll(() => {
  rmSync(auditDirectory, { recursive: true, force: true });
});

const approved = {
  'delayed-retry-type': 'failed',
  'delayed-retry-min': 1000,
  'delayed-retry-max': 30000,
};

function config(
  queue: string,
  dlx: string,
  overrides: Partial<PolicyOperatorConfig> = {},
): PolicyOperatorConfig {
  return {
    mode: 'verify',
    managementUrl: env.managementUrl,
    credentials: { username: env.adminUser, password: env.adminPassword },
    vhost: '/',
    queue,
    managedPolicyName: unique('it.attestation-policy'),
    managedPattern: `^${escapePattern(queue)}$`,
    managedPriority: 10,
    applyTo: 'quorum_queues',
    delayedRetryType: 'failed',
    delayedRetryMinMs: 1000,
    delayedRetryMaxMs: 30000,
    deliveryLimit: 20,
    dlx,
    dlqRoutingKey: 'dead',
    maxLength: 100000,
    maxLengthBytes: 104857600,
    ownershipAllowlist: [],
    approvedQueues: [],
    approvalReference: undefined,
    auditFilePath: join(auditDirectory, `${unique('audit')}.jsonl`),
    ...overrides,
  };
}

function service(operatorConfig: PolicyOperatorConfig): PolicyService {
  return new PolicyService({
    client: admin,
    config: operatorConfig,
    journal: new PolicyAuditJournal(operatorConfig.auditFilePath),
    sleeper: { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
    verificationAttempts: 60,
    verificationDelayMs: 500,
  });
}

async function provisionPolicy(
  operatorConfig: PolicyOperatorConfig,
  definition: Record<string, unknown>,
): Promise<void> {
  await createPolicy(
    admin,
    operatorConfig.managedPolicyName,
    operatorConfig.managedPattern,
    definition,
    10,
  );
  await waitFor(async () => {
    const stats = await queueStats(admin, operatorConfig.queue);
    if (stats?.policy !== operatorConfig.managedPolicyName) {
      return undefined;
    }
    const view = await admin.get<{
      effective_policy_definition?: Record<string, unknown>;
    }>(
      `/api/queues/${encodeURIComponent(operatorConfig.vhost)}/${encodeURIComponent(operatorConfig.queue)}`,
    );
    return view?.effective_policy_definition === undefined ? undefined : true;
  }, 20_000, 100);
}

const bound: PolicyBinding = {
  environment: 'disposable',
  brokerCluster: 'rabbit@disposable',
  vhost: '/',
  queue: 'disposable.queue',
  policyFingerprint: 'a'.repeat(64),
};

describe('disposable verifier read-only probe', () => {
  it('observes a matching effective policy without mutation', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const operatorConfig = config(topology.queue, topology.dlx, {
      managedPattern: `^${escapePattern(topology.queue)}$`,
    });
    await provisionPolicy(operatorConfig, approved);
    const before = await listPolicies(admin);
    const expected: PolicyBinding = {
      ...bound,
      queue: topology.queue,
      policyFingerprint: computePolicyFingerprint(approved),
    };
    const probe = createReadOnlyPolicyProbe({
      service: service(operatorConfig),
      config: operatorConfig,
      expected,
      expectedFingerprint: expected.policyFingerprint,
    });
    const result = await probe({
      challengeId: '22222222-2222-4222-8222-222222222222',
      consumerInstanceId: '11111111-1111-4111-8111-111111111111',
      replicaId: 'replica-1',
      expected,
    });
    expect(result).toEqual({
      environment: expected.environment,
      brokerCluster: expected.brokerCluster,
      vhost: expected.vhost,
      queue: topology.queue,
      policyFingerprint: expected.policyFingerprint,
    });
    const after = await listPolicies(admin);
    expect(after.map((policy) => policy.name)).toEqual(before.map((policy) => policy.name));
    await deletePolicy(admin, operatorConfig.managedPolicyName);
  });

  it('maps a missing policy to a bounded probe failure', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const operatorConfig = config(topology.queue, topology.dlx, {
      managedPattern: `^${escapePattern(topology.queue)}$`,
    });
    const expected: PolicyBinding = {
      ...bound,
      queue: topology.queue,
      policyFingerprint: computePolicyFingerprint(approved),
    };
    const probe = createReadOnlyPolicyProbe({
      service: service(operatorConfig),
      config: operatorConfig,
      expected,
      expectedFingerprint: expected.policyFingerprint,
    });
    await expect(
      probe({
        challengeId: '22222222-2222-4222-8222-222222222222',
        consumerInstanceId: '11111111-1111-4111-8111-111111111111',
        replicaId: 'replica-1',
        expected,
      }),
    ).rejects.toMatchObject({ reason: 'policy_missing' });
  });

  it('maps a mismatched policy and fingerprint to bounded failures', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const operatorConfig = config(topology.queue, topology.dlx, {
      managedPattern: `^${escapePattern(topology.queue)}$`,
    });
    await provisionPolicy(operatorConfig, { ...approved, 'delayed-retry-min': 5000 });
    const expected: PolicyBinding = {
      ...bound,
      queue: topology.queue,
      policyFingerprint: computePolicyFingerprint(approved),
    };
    const probe = createReadOnlyPolicyProbe({
      service: service(operatorConfig),
      config: operatorConfig,
      expected,
      expectedFingerprint: expected.policyFingerprint,
    });
    const rejection = await probe({
      challengeId: '22222222-2222-4222-8222-222222222222',
      consumerInstanceId: '11111111-1111-4111-8111-111111111111',
      replicaId: 'replica-1',
      expected,
    }).catch((error: unknown) => error);
    expect(rejection).toBeInstanceOf(PolicyProbeError);
    expect((rejection as PolicyProbeError).reason).toBe('policy_mismatch');
    await deletePolicy(admin, operatorConfig.managedPolicyName);
  });

  it('runs the real probe, verifier loop and consumer gate end to end', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 20 });
    const operatorConfig = config(topology.queue, topology.dlx, {
      managedPattern: `^${escapePattern(topology.queue)}$`,
    });
    await provisionPolicy(operatorConfig, approved);
    const expected: PolicyBinding = {
      ...bound,
      queue: topology.queue,
      policyFingerprint: computePolicyFingerprint(approved),
    };
    const probe = createReadOnlyPolicyProbe({
      service: service(operatorConfig),
      config: operatorConfig,
      expected,
      expectedFingerprint: expected.policyFingerprint,
    });

    const root = mkdtempSync(join(tmpdir(), 'disposable-attestation-runtime-'));
    try {
      const store = new PolicyChallengeStore(
        join(root, 'challenges'),
        join(root, 'attestations'),
      );
      await store.initialize();
      const sequence = new PolicySequenceState(join(root, 'sequence.json'));
      await sequence.initialize(0);
      const lock = new PolicyVerifierLock(join(root, 'verifier.lock'));
      const timers: PolicyVerifierTimers = {
        setTimeout: () => 0,
        clearTimeout: () => undefined,
        setInterval: () => 0,
        clearInterval: () => undefined,
      };
      const { privateKey, publicKey } = generateKeyPairSync('ed25519');
      const verifierConfig: PolicyAttestationVerifierConfig = {
        role: 'verifier',
        nodeEnv: 'development',
        identity: {
          isolation: 'same-uid-development',
          sameUid: true,
          verifierUid: process.getuid?.() ?? 0,
          consumerUid: process.getuid?.() ?? 0,
        },
        challengeDirectory: join(root, 'challenges'),
        attestationDirectory: join(root, 'attestations'),
        challengeDirectoryMode: 0o700,
        attestationDirectoryMode: 0o700,
        challengeDocumentMode: 0o600,
        attestationDocumentMode: 0o600,
        publicKeyringPath: join(root, 'keyring.json'),
        expected,
        timing: {
          verifierIntervalMs: 30_000,
          verificationTimeoutMs: 10_000,
          attestationTtlMs: 90_000,
          challengeLifetimeMs: 120_000,
          startupWaitMs: 90_000,
          watchdogMs: 5_000,
          clockSkewMs: 5_000,
        },
        privateKeyPath: join(root, 'private.pem'),
        verifierSequencePath: join(root, 'sequence.json'),
        verifierLockPath: join(root, 'verifier.lock'),
        auditFilePath: undefined,
        keyId: 'disposable-verifier',
        probe: operatorConfig,
        healthHost: '127.0.0.1',
        healthPort: 3102,
      };
      const loop = buildPolicyVerifierLoop({
        config: verifierConfig,
        store,
        sequence,
        lock,
        privateKey,
        probe,
        timers,
      });
      await loop.start();
      const acceptance = new ConsumerAcceptanceState(join(root, 'accepted.json'));
      await acceptance.initialize(0);
      const gateStore = {
        writeChallenge: async (challenge: Parameters<typeof store.writeChallenge>[0]) => {
          await store.writeChallenge(challenge);
          await loop.runOnce();
        },
        listAttestations: () => store.listAttestations(),
      };
      const result = await runPolicyAttestationGate({
        store: gateStore,
        keyring: new Map([['disposable-verifier', publicKey]]),
        acceptanceState: acceptance,
        expected,
        replicaId: 'disposable-replica-1',
        timeoutMs: 10_000,
        pollIntervalMs: 100,
      });
      expect(result.sequence).toBe(1);
      expect(result.attestation.result).toBe('success');
      expect(await acceptance.read()).toBe(1);
      await loop.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
      await deletePolicy(admin, operatorConfig.managedPolicyName);
    }
  });
});
