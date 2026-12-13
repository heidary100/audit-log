import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { policyVerifierReady } from '../metrics/metrics.registry.js';
import {
  buildPolicyAttestationVerifierConfig,
  type PolicyAttestationVerifierConfig,
} from './policy-attestation-runtime-config.js';
import { createPolicyChallenge, type PolicyBinding } from './policy-attestation.js';
import { PolicyChallengeStore } from './policy-challenge-store.js';
import {
  PolicySequenceState,
  PolicyVerifierLock,
  type PolicyVerifierAuditEvent,
  type PolicyVerifierIterationResult,
  type PolicyVerifierTimers,
} from './policy-verifier-loop.js';
import {
  buildPolicyVerifierLoop,
  sanitizeVerifierAuditEvent,
  startPolicyVerifier,
  type PolicyVerifierAuditRecord,
  type PolicyVerifierHealthLike,
  type PolicyVerifierLockLike,
  type PolicyVerifierLoopLike,
  type PolicyVerifierStoreLike,
} from './policy-verifier-runtime.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const INSTANCE = '11111111-1111-4111-8111-111111111111';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';

const expected: PolicyBinding = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

const iterationResult: PolicyVerifierIterationResult = {
  processed: 0,
  skipped: 0,
  overlapped: false,
  outcomes: [],
};

function fakeLoop(running = false): PolicyVerifierLoopLike & {
  running: boolean;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  runOnce: ReturnType<typeof vi.fn>;
} {
  const loop = {
    running,
    get isRunning(): boolean {
      return this.running;
    },
    start: vi.fn(async (): Promise<void> => {
      loop.running = true;
    }),
    stop: vi.fn(async (): Promise<void> => {
      loop.running = false;
    }),
    runOnce: vi.fn(async (): Promise<PolicyVerifierIterationResult> => iterationResult),
  };
  return loop;
}

function fakeHealth(): PolicyVerifierHealthLike & {
  start: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
} {
  return { start: vi.fn(async () => undefined), close: vi.fn(async () => undefined) };
}

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'policy-verifier-runtime-'));
  directories.push(root);
  return root;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('policy verifier runtime lifecycle', () => {
  it('initializes, starts, reports readiness, runs an iteration and stops idempotently', async () => {
    const root = tempRoot();
    const loop = fakeLoop();
    const health = fakeHealth();
    const store: PolicyVerifierStoreLike = { initialize: vi.fn(async () => undefined) };
    const lock: PolicyVerifierLockLike = { isHeld: true };
    const ready = vi.spyOn(policyVerifierReady, 'set');
    const runtime = await startPolicyVerifier({ store, loop, lock, health });
    expect(store.initialize).toHaveBeenCalledOnce();
    expect(loop.start).toHaveBeenCalledOnce();
    expect(health.start).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledWith(1);
    expect(runtime.isReady()).toBe(true);

    loop.running = false;
    expect(runtime.isReady()).toBe(false);
    loop.running = true;
    (lock as { isHeld: boolean }).isHeld = false;
    expect(runtime.isReady()).toBe(false);
    (lock as { isHeld: boolean }).isHeld = true;

    await expect(runtime.runOnce()).resolves.toBe(iterationResult);
    await runtime.stop();
    expect(loop.stop).toHaveBeenCalledOnce();
    expect(health.close).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenLastCalledWith(0);
    await runtime.stop();
    expect(loop.stop).toHaveBeenCalledOnce();
    void root;
  });

  it('stops the loop when the health listener cannot start', async () => {
    const loop = fakeLoop();
    const health = fakeHealth();
    health.start.mockRejectedValueOnce(new Error('port in use'));
    const ready = vi.spyOn(policyVerifierReady, 'set');
    await expect(
      startPolicyVerifier({
        store: { initialize: async () => undefined },
        loop,
        lock: { isHeld: true },
        health,
      }),
    ).rejects.toThrow(/port in use/);
    expect(loop.stop).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenLastCalledWith(0);
  });
});

describe('bounded verifier audit mapping', () => {
  it('maps every loop event to an allowlisted record', () => {
    expect(
      sanitizeVerifierAuditEvent({
        type: 'attestation',
        challengeId: CHALLENGE_ID,
        consumerInstanceId: INSTANCE,
        replicaId: 'replica-1',
        sequence: 3,
        result: 'failure',
        reason: 'policy_mismatch',
        durationMs: 12,
        secret: 'must-not-appear',
      } as PolicyVerifierAuditEvent),
    ).toEqual({
      event: 'policy_verifier',
      type: 'attestation',
      challengeId: CHALLENGE_ID,
      consumerInstanceId: INSTANCE,
      sequence: 3,
      result: 'failure',
      reason: 'policy_mismatch',
      durationMs: 12,
    });
    expect(
      sanitizeVerifierAuditEvent({
        type: 'attestation',
        challengeId: CHALLENGE_ID,
        consumerInstanceId: INSTANCE,
        replicaId: 'replica-1',
        sequence: 4,
        result: 'success',
        durationMs: 13,
      }),
    ).not.toHaveProperty('reason');
    expect(
      sanitizeVerifierAuditEvent({
        type: 'skipped',
        challengeId: CHALLENGE_ID,
        reason: 'expired',
      }),
    ).toEqual({
      event: 'policy_verifier',
      type: 'skipped',
      challengeId: CHALLENGE_ID,
      reason: 'expired',
    });
    expect(
      sanitizeVerifierAuditEvent({ type: 'slow', durationMs: 100 }),
    ).toEqual({ event: 'policy_verifier', type: 'slow', durationMs: 100 });
    expect(
      sanitizeVerifierAuditEvent({ type: 'iteration_error', code: 'LOCK_FAILED' }),
    ).toEqual({
      event: 'policy_verifier',
      type: 'iteration_error',
      code: 'LOCK_FAILED',
    });
  });
});

describe('verifier loop wiring', () => {
  const { privateKey } = generateKeyPairSync('ed25519');

  function config(root: string): PolicyAttestationVerifierConfig {
    return buildPolicyAttestationVerifierConfig(
      {
        NODE_ENV: 'test',
        POLICY_ATTESTATION_SAME_UID: 'true',
        POLICY_ATTESTATION_ENVIRONMENT: expected.environment,
        POLICY_ATTESTATION_BROKER_CLUSTER: expected.brokerCluster,
        POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: expected.policyFingerprint,
        POLICY_ATTESTATION_CHALLENGE_DIR: join(root, 'challenges'),
        POLICY_ATTESTATION_ATTESTATION_DIR: join(root, 'attestations'),
        POLICY_ATTESTATION_KEYRING_FILE: join(root, 'keyring.json'),
        POLICY_ATTESTATION_PRIVATE_KEY_FILE: join(root, 'private.pem'),
        POLICY_ATTESTATION_SEQUENCE_FILE: join(root, 'sequence.json'),
        POLICY_ATTESTATION_LOCK_FILE: join(root, 'verifier.lock'),
        POLICY_ATTESTATION_KEY_ID: 'key-1',
        POLICY_ATTESTATION_MANAGEMENT_URL: 'http://127.0.0.1:15672',
        POLICY_ATTESTATION_MANAGEMENT_USER: 'probe',
        POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'probe-password',
      },
      { repositoryRoot: join(root, 'repository') },
    );
  }

  const timers: PolicyVerifierTimers = {
    setTimeout: vi.fn(),
    clearTimeout: vi.fn(),
    setInterval: vi.fn(() => 1),
    clearInterval: vi.fn(),
  };

  it('runs the reviewed loop and records a sanitized attestation', async () => {
    const root = tempRoot();
    const verifierConfig = config(root);
    const store = new PolicyChallengeStore(
      verifierConfig.challengeDirectory,
      verifierConfig.attestationDirectory,
      {
        challengeDirectoryMode: 0o700,
        attestationDirectoryMode: 0o700,
        challengeDocumentMode: 0o600,
        attestationDocumentMode: 0o600,
      },
    );
    const sequence = new PolicySequenceState(verifierConfig.verifierSequencePath);
    await sequence.initialize();
    const lock = new PolicyVerifierLock(verifierConfig.verifierLockPath);
    const records: PolicyVerifierAuditRecord[] = [];
    const loop = buildPolicyVerifierLoop({
      config: { ...verifierConfig, expected, timing: verifierConfig.timing },
      store,
      sequence,
      lock,
      privateKey,
      probe: async () => expected,
      audit: {
        record: (record) => {
          records.push(record);
        },
      },
      now: () => NOW,
      timers,
    });
    await store.initialize();
    await loop.start();
    await store.writeChallenge(
      createPolicyChallenge(
        { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected },
        { now: NOW, id: () => CHALLENGE_ID, nonce: () => Buffer.alloc(32, 7) },
      ),
    );
    await loop.runOnce();
    await loop.stop();

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      event: 'policy_verifier',
      type: 'attestation',
      challengeId: CHALLENGE_ID,
      consumerInstanceId: INSTANCE,
      sequence: 1,
      result: 'success',
    });
    expect(Object.keys(records[0]!).sort()).toEqual([
      'challengeId',
      'consumerInstanceId',
      'durationMs',
      'event',
      'result',
      'sequence',
      'type',
    ]);
  });

  it('builds a loop without an audit sink', () => {
    const root = tempRoot();
    const verifierConfig = config(root);
    const loop = buildPolicyVerifierLoop({
      config: verifierConfig,
      store: new PolicyChallengeStore(
        verifierConfig.challengeDirectory,
        verifierConfig.attestationDirectory,
      ),
      sequence: new PolicySequenceState(verifierConfig.verifierSequencePath),
      lock: new PolicyVerifierLock(verifierConfig.verifierLockPath),
      privateKey,
      probe: async () => expected,
    });
    expect(loop).toBeDefined();
  });
});
