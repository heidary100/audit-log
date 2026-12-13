import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PolicyAttestationTimeoutError,
  waitForVerifiedAttestation,
  type PolicyAttestationSource,
  type WaitForVerifiedAttestationInput,
} from './policy-consumer-verification.js';
import {
  PolicyAttestationExpiryTracker,
  PolicyProtocolError,
  createPolicyChallenge,
  signPolicyAttestation,
  type PolicyAttestation,
  type PolicyBinding,
} from './policy-attestation.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const INSTANCE = '11111111-1111-4111-8111-111111111111';
const INSTANCE_TWO = '11111111-1111-4111-8111-111111111112';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';
const CHALLENGE_ID_TWO = '22222222-2222-4222-8222-222222222223';
const ATTESTATION_ID = '33333333-3333-4333-8333-333333333333';

const binding: PolicyBinding = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keyring = new Map([['key-1', publicKey]]);

function challenge(id = CHALLENGE_ID, instanceId = INSTANCE, now = NOW) {
  return createPolicyChallenge(
    { consumerInstanceId: instanceId, replicaId: 'replica-1', expected: binding },
    { now, nonce: () => Buffer.alloc(32, 7), id: () => id },
  );
}

function attestation(
  sequence: number,
  id: string,
  challengeValue = challenge(),
  now = NOW,
): PolicyAttestation {
  return signPolicyAttestation(
    {
      challenge: challengeValue,
      expected: binding,
      sequence,
      result: 'success',
      observed: binding,
      keyId: 'key-1',
      now,
      id,
    },
    privateKey,
  );
}

function source(attestations: readonly PolicyAttestation[]): PolicyAttestationSource {
  return { listAttestations: async () => attestations };
}

function freshnessTracker(): PolicyAttestationExpiryTracker {
  return new PolicyAttestationExpiryTracker(90_000, () => 0);
}

describe('consumer-side verified startup helper', () => {
  it('returns the highest-sequence valid attestation', async () => {
    const invalid = { ...attestation(3, '44444444-4444-4444-8444-444444444444'), signature: 'A'.repeat(86) };
    const result = await waitForVerifiedAttestation({
      store: source([
        attestation(1, ATTESTATION_ID),
        attestation(2, '55555555-5555-4555-8555-555555555555'),
        invalid,
      ]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      expiryTracker: freshnessTracker(),
      lastAcceptedSequence: 0,
      timeoutMs: 100,
      now: () => NOW,
    });
    expect(result.sequence).toBe(2);
  });

  it('ignores stale, wrong-instance, invalid-signature and expired documents', async () => {
    const otherChallenge = challenge(CHALLENGE_ID_TWO, INSTANCE_TWO);
    const expiredNow = new Date(NOW.getTime() + 100_000);
    let monotonic = 0;
    const result = await waitForVerifiedAttestation({
      store: source([
        attestation(9, '66666666-6666-4666-8666-666666666666', otherChallenge),
        { ...attestation(8, '77777777-7777-4777-8777-777777777777'), consumerInstanceId: INSTANCE_TWO },
        { ...attestation(7, '88888888-8888-4888-8888-888888888888'), signature: 'A'.repeat(86) },
        attestation(6, '99999999-9999-4999-8999-999999999999'),
      ]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      expiryTracker: freshnessTracker(),
      lastAcceptedSequence: 0,
      timeoutMs: 50,
      pollIntervalMs: 10,
      now: () => expiredNow,
      monotonicNow: () => monotonic,
      sleeper: {
        sleep: async (milliseconds) => {
          monotonic += milliseconds;
        },
      },
    }).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(PolicyAttestationTimeoutError);
  });

  it('ignores a sequence that is not above the last accepted value', async () => {
    let monotonic = 0;
    const result = await waitForVerifiedAttestation({
      store: source([attestation(1, ATTESTATION_ID)]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      expiryTracker: freshnessTracker(),
      lastAcceptedSequence: 1,
      timeoutMs: 50,
      pollIntervalMs: 10,
      now: () => NOW,
      monotonicNow: () => monotonic,
      sleeper: {
        sleep: async (milliseconds) => {
          monotonic += milliseconds;
        },
      },
    }).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(PolicyAttestationTimeoutError);
  });

  it('accepts a valid attestation that advances the last accepted sequence', async () => {
    const result = await waitForVerifiedAttestation({
      store: source([attestation(6, ATTESTATION_ID)]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      expiryTracker: freshnessTracker(),
      lastAcceptedSequence: 5,
      timeoutMs: 100,
      now: () => NOW,
    });
    expect(result.sequence).toBe(6);
  });

  it('times out with a bounded error when nothing verifies', async () => {
    let monotonic = 0;
    await expect(
      waitForVerifiedAttestation({
        store: source([]),
        challenge: challenge(),
        keyring,
        consumerInstanceId: INSTANCE,
        expiryTracker: freshnessTracker(),
        lastAcceptedSequence: 0,
        timeoutMs: 100,
        pollIntervalMs: 25,
        now: () => NOW,
        monotonicNow: () => monotonic,
        sleeper: {
          sleep: async (milliseconds) => {
            monotonic += milliseconds;
          },
        },
      }),
    ).rejects.toBeInstanceOf(PolicyAttestationTimeoutError);
  });

  it('rejects invalid timeout, poll interval and last accepted sequence inputs', async () => {
    const base = {
      store: source([]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      expiryTracker: freshnessTracker(),
      now: () => NOW,
    };
    for (const timeoutMs of [0, 1.5]) {
      await expect(
        waitForVerifiedAttestation({ ...base, lastAcceptedSequence: 0, timeoutMs }),
      ).rejects.toMatchObject({ code: 'INVALID_TIMING' });
    }
    await expect(
      waitForVerifiedAttestation({
        ...base,
        lastAcceptedSequence: 0,
        timeoutMs: 100,
        pollIntervalMs: 0,
      }),
    ).rejects.toBeInstanceOf(PolicyProtocolError);
    await expect(
      waitForVerifiedAttestation({ ...base, lastAcceptedSequence: -1 }),
    ).rejects.toMatchObject({ code: 'INVALID_SEQUENCE' });
  });

  it('uses the default clock, monotonic clock, sleeper and timeout inputs', async () => {
    const currentChallenge = createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      { nonce: () => Buffer.alloc(32, 7), id: () => CHALLENGE_ID },
    );
    const current = signPolicyAttestation(
      {
        challenge: currentChallenge,
        expected: binding,
        sequence: 1,
        result: 'success',
        observed: binding,
        keyId: 'key-1',
        id: ATTESTATION_ID,
      },
      privateKey,
    );
    const result = await waitForVerifiedAttestation({
      store: source([current]),
      challenge: currentChallenge,
      keyring,
      consumerInstanceId: INSTANCE,
      expiryTracker: freshnessTracker(),
      lastAcceptedSequence: 0,
    });
    expect(result.sequence).toBe(1);
  });

  it('uses the default sleeper while polling with a supplied timing override', async () => {
    let calls = 0;
    const result = await waitForVerifiedAttestation({
      store: {
        listAttestations: async () => {
          calls += 1;
          return calls === 1 ? [] : [attestation(1, ATTESTATION_ID)];
        },
      },
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      expiryTracker: freshnessTracker(),
      lastAcceptedSequence: 0,
      timeoutMs: 1_000,
      timing: { watchdogMs: 1 },
      now: () => NOW,
    });
    expect(result.sequence).toBe(1);
  });

  it('polls past a signed failure until the bounded timeout', async () => {
    const failure = signPolicyAttestation(
      {
        challenge: challenge(),
        expected: binding,
        sequence: 1,
        result: 'failure',
        reason: 'policy_missing',
        observed: null,
        keyId: 'key-1',
        now: NOW,
        id: ATTESTATION_ID,
      },
      privateKey,
    );
    let monotonic = 0;
    await expect(
      waitForVerifiedAttestation({
        store: source([failure]),
        challenge: challenge(),
        keyring,
        consumerInstanceId: INSTANCE,
        expiryTracker: freshnessTracker(),
        lastAcceptedSequence: 0,
        timeoutMs: 50,
        pollIntervalMs: 10,
        now: () => NOW,
        monotonicNow: () => monotonic,
        sleeper: {
          sleep: async (milliseconds) => {
            monotonic += milliseconds;
          },
        },
      }),
    ).rejects.toBeInstanceOf(PolicyAttestationTimeoutError);
  });

  it('updates the supplied monotonic expiry tracker after a successful verification', async () => {
    const tracker = new PolicyAttestationExpiryTracker(90_000, () => 1_000);
    const result = await waitForVerifiedAttestation({
      store: source([attestation(1, ATTESTATION_ID)]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      lastAcceptedSequence: 0,
      timeoutMs: 100,
      now: () => NOW,
      expiryTracker: tracker,
    });
    expect(result.sequence).toBe(1);
    expect(tracker.deadlineMonotonic()).toBe(91_000);
    expect(tracker.isExpired()).toBe(false);
  });

  it('does not advance the tracker on a signed failure and updates it on a later success', async () => {
    const tracker = new PolicyAttestationExpiryTracker(90_000, () => 500);
    tracker.accept(new Date(NOW.getTime() + 90_000), NOW);
    expect(tracker.isExpired()).toBe(false);
    const failure = signPolicyAttestation(
      {
        challenge: challenge(),
        expected: binding,
        sequence: 1,
        result: 'failure',
        reason: 'policy_missing',
        observed: null,
        keyId: 'key-1',
        now: NOW,
        id: ATTESTATION_ID,
      },
      privateKey,
    );
    let monotonic = 0;
    await expect(
      waitForVerifiedAttestation({
        store: source([failure]),
        challenge: challenge(),
        keyring,
        consumerInstanceId: INSTANCE,
        lastAcceptedSequence: 0,
        timeoutMs: 50,
        pollIntervalMs: 10,
        now: () => NOW,
        monotonicNow: () => monotonic,
        sleeper: {
          sleep: async (milliseconds) => {
            monotonic += milliseconds;
          },
        },
        expiryTracker: tracker,
      }),
    ).rejects.toBeInstanceOf(PolicyAttestationTimeoutError);
    // The helper reset the previous deadline and the signed failure did not seed it.
    expect(tracker.isExpired()).toBe(true);
    expect(tracker.deadlineMonotonic()).toBeNull();

    const result = await waitForVerifiedAttestation({
      store: source([attestation(1, ATTESTATION_ID)]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      lastAcceptedSequence: 0,
      timeoutMs: 100,
      now: () => NOW,
      expiryTracker: tracker,
    });
    expect(result.sequence).toBe(1);
    expect(tracker.deadlineMonotonic()).toBe(90_500);
    expect(tracker.isExpired()).toBe(false);
  });

  it('requires a monotonic expiry tracker so freshness cannot be silently omitted', async () => {
    const withoutTracker = {
      store: source([]),
      challenge: challenge(),
      keyring,
      consumerInstanceId: INSTANCE,
      lastAcceptedSequence: 0,
    } as unknown as WaitForVerifiedAttestationInput;
    await expect(waitForVerifiedAttestation(withoutTracker)).rejects.toMatchObject({
      code: 'INVALID_TIMING',
    });
  });

  it('does not import verifier-only modules or state into the runtime entrypoints', () => {
    for (const file of [
      'src/main.ts',
      'src/app.module.ts',
      'scripts/consumer.ts',
      'scripts/start-consumer-verified.ts',
    ]) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(
        /policy-verifier-loop|policy-verifier-probe|policy-verifier-runtime|policy-service|policy-config|policy-cli|PolicyVerifierLock|PolicySequenceState/,
      );
    }
  });

  it('keeps the consumer gate free of a private key or management credential loader', () => {
    for (const file of ['scripts/consumer.ts', 'scripts/start-consumer-verified.ts']) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(
        /loadPrivateSigningKey|createPolicyService|MANAGEMENT_PASSWORD|PRIVATE_KEY_FILE/,
      );
    }
  });

  it('contains no policy-attestation private key in runtime configuration', () => {
    for (const file of [
      '../../.env.example',
      '../../infra/docker-compose.yml',
      'src/main.ts',
      'scripts/consumer.ts',
      'scripts/start-consumer-verified.ts',
    ]) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
    }
  });
});
