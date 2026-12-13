import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { policyAttestationTotal } from '../metrics/metrics.registry.js';
import {
  ConsumerAcceptanceState,
  ConsumerAcceptanceStateError,
} from './consumer-acceptance-state.js';
import {
  PolicyGateError,
  runPolicyAttestationGate,
  type ConsumerGateStore,
  type PolicyConsumerGateAuditEvent,
} from './policy-consumer-gate.js';
import {
  createPolicyChallenge,
  signPolicyAttestation,
  type PolicyAttestation,
  type PolicyAttestationTiming,
  type PolicyBinding,
  type PolicyChallenge,
} from './policy-attestation.js';
import type { PolicyAttestationSleeper } from './policy-consumer-verification.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const INSTANCE = '11111111-1111-4111-8111-111111111111';
const OTHER_INSTANCE = '11111111-1111-4111-8111-111111111112';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';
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

const timing: Partial<PolicyAttestationTiming> = {
  verifierIntervalMs: 10_000,
  verificationTimeoutMs: 1_000,
  attestationTtlMs: 90_000,
  challengeLifetimeMs: 120_000,
  startupWaitMs: 90_000,
  watchdogMs: 5_000,
  clockSkewMs: 5_000,
};

class FakeStore implements ConsumerGateStore {
  readonly challenges: PolicyChallenge[] = [];
  attestations: PolicyAttestation[] = [];
  writeError: Error | undefined;
  listError: Error | undefined;
  listErrorAfter: number | undefined;
  private listCalls = 0;
  signOnWrite:
    | ((challenge: PolicyChallenge) => PolicyAttestation | undefined)
    | undefined;

  async writeChallenge(challenge: PolicyChallenge): Promise<void> {
    if (this.writeError !== undefined) {
      throw this.writeError;
    }
    this.challenges.push(challenge);
    const signed = this.signOnWrite?.(challenge);
    if (signed !== undefined) {
      this.attestations.push(signed);
    }
  }

  async listAttestations(): Promise<readonly PolicyAttestation[]> {
    this.listCalls += 1;
    if (
      this.listErrorAfter !== undefined &&
      this.listCalls >= this.listErrorAfter
    ) {
      throw new Error('list failure');
    }
    if (this.listError !== undefined) {
      throw this.listError;
    }
    return this.attestations;
  }
}

function successAttestation(
  challenge: PolicyChallenge,
  sequence = 7,
  id = ATTESTATION_ID,
): PolicyAttestation {
  return signPolicyAttestation(
    {
      challenge,
      expected: binding,
      sequence,
      result: 'success',
      observed: binding,
      keyId: 'key-1',
      now: new Date(challenge.issuedAt),
      id,
    },
    privateKey,
  );
}

function failureAttestation(
  challenge: PolicyChallenge,
  sequence = 1,
  id = '44444444-4444-4444-8444-444444444444',
): PolicyAttestation {
  return signPolicyAttestation(
    {
      challenge,
      expected: binding,
      sequence,
      result: 'failure',
      reason: 'policy_mismatch',
      observed: null,
      keyId: 'key-1',
      now: new Date(challenge.issuedAt),
      id,
    },
    privateKey,
  );
}

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'policy-gate-'));
  directories.push(root);
  return root;
}

async function acceptanceState(initial = 0): Promise<ConsumerAcceptanceState> {
  const state = new ConsumerAcceptanceState(join(tempRoot(), 'state.json'));
  await state.initialize(initial);
  return state;
}

function sleeper(): { sleeper: PolicyAttestationSleeper; now: () => number } {
  let monotonic = 0;
  return {
    sleeper: {
      sleep: async (milliseconds) => {
        monotonic += milliseconds;
      },
    },
    now: () => monotonic,
  };
}

async function expectGateCode(
  operation: () => Promise<unknown>,
  code: string,
): Promise<PolicyGateError> {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(PolicyGateError);
    expect((error as PolicyGateError).code).toBe(code);
    return error as PolicyGateError;
  }
  throw new Error('expected a PolicyGateError');
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('consumer policy-attestation gate', () => {
  it('starts only after a verified success and persists the accepted sequence', async () => {
    const store = new FakeStore();
    store.signOnWrite = (challenge) => successAttestation(challenge);
    const state = await acceptanceState(0);
    const audits: PolicyConsumerGateAuditEvent[] = [];
    const result = await runPolicyAttestationGate({
      store,
      keyring,
      acceptanceState: state,
      expected: binding,
      replicaId: 'replica-1',
      consumerInstanceId: INSTANCE,
      timing,
      now: () => NOW,
      audit: (event) => {
        audits.push(event);
      },
    });
    expect(result.sequence).toBe(7);
    expect(result.attestation.sequence).toBe(7);
    expect(await state.read()).toBe(7);
    expect(store.challenges).toHaveLength(1);
    expect(store.challenges[0]?.consumerInstanceId).toBe(INSTANCE);
    expect(audits).toEqual([
      {
        type: 'policy_attestation_gate',
        outcome: 'success',
        sequence: 7,
        durationMs: expect.any(Number),
      },
    ]);
  });

  it('uses the wall clock and a fresh instance id when none is supplied', async () => {
    const store = new FakeStore();
    store.signOnWrite = (challenge) => successAttestation(challenge, 3);
    const state = await acceptanceState(0);
    const result = await runPolicyAttestationGate({
      store,
      keyring,
      acceptanceState: state,
      expected: binding,
      replicaId: 'replica-1',
      timing,
    });
    expect(result.sequence).toBe(3);
    expect(store.challenges[0]?.consumerInstanceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('honours injected challenge id and nonce sources', async () => {
    const store = new FakeStore();
    store.signOnWrite = (challenge) => successAttestation(challenge);
    const result = await runPolicyAttestationGate({
      store,
      keyring,
      acceptanceState: await acceptanceState(0),
      expected: binding,
      replicaId: 'replica-1',
      consumerInstanceId: INSTANCE,
      timing,
      now: () => NOW,
      id: () => CHALLENGE_ID,
      nonce: () => Buffer.alloc(32, 9),
    });
    expect(result.sequence).toBe(7);
    expect(store.challenges[0]?.challengeId).toBe(CHALLENGE_ID);
    expect(store.challenges[0]?.nonce).toBe(Buffer.alloc(32, 9).toString('base64url'));
  });

  it('fails closed on a signed policy failure with the bounded reason', async () => {
    const store = new FakeStore();
    store.signOnWrite = (challenge) => {
      store.attestations.push(
        failureAttestation(challenge, 2, '55555555-5555-4555-8555-555555555555'),
      );
      return failureAttestation(challenge);
    };
    const clock = sleeper();
    const state = await acceptanceState(0);
    const audits: PolicyConsumerGateAuditEvent[] = [];
    const signed = await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store,
          keyring,
          acceptanceState: state,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
          audit: (event) => {
            audits.push(event);
          },
        }),
      'GATE_SIGNED_FAILURE',
    );
    expect(signed.signedReason).toBe('policy_mismatch');
    expect(audits[0]?.code).toBe('GATE_SIGNED_FAILURE');
    expect(audits[0]?.signedReason).toBe('policy_mismatch');
    expect(await state.read()).toBe(0);
  });

  it('fails closed on timeout with no attestation', async () => {
    const store = new FakeStore();
    const clock = sleeper();
    const state = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store,
          keyring,
          acceptanceState: state,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_TIMEOUT',
    );
    expect(await state.read()).toBe(0);
  });

  it('fails closed on replayed, expired or wrong-instance evidence', async () => {
    const clock = sleeper();
    const replayed = new FakeStore();
    replayed.signOnWrite = (challenge) => successAttestation(challenge, 5);
    const state = await acceptanceState(5);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: replayed,
          keyring,
          acceptanceState: state,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_TIMEOUT',
    );

    const expired = new FakeStore();
    expired.signOnWrite = (challenge) => successAttestation(challenge);
    const expiredState = await acceptanceState(0);
    let nowCalls = 0;
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: expired,
          keyring,
          acceptanceState: expiredState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () =>
            nowCalls++ === 0
              ? NOW
              : new Date(NOW.getTime() + 200_000),
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_TIMEOUT',
    );

    const wrongInstance = new FakeStore();
    wrongInstance.signOnWrite = () =>
      successAttestation(
        createPolicyChallenge(
          {
            consumerInstanceId: OTHER_INSTANCE,
            replicaId: 'replica-1',
            expected: binding,
          },
          { now: NOW, id: () => CHALLENGE_ID, nonce: () => Buffer.alloc(32, 7) },
        ),
      );
    const wrongInstanceState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: wrongInstance,
          keyring,
          acceptanceState: wrongInstanceState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
          id: () => CHALLENGE_ID,
        }),
      'GATE_TIMEOUT',
    );
  });

  it('fails closed on corrupt acceptance state', async () => {
    const root = tempRoot();
    const path = join(root, 'state.json');
    writeFileSync(path, 'corrupt');
    const state = new ConsumerAcceptanceState(path);
    const store = new FakeStore();
    store.signOnWrite = (challenge) => successAttestation(challenge);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store,
          keyring,
          acceptanceState: state,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
        }),
      'GATE_STATE_ERROR',
    );
  });

  it('fails closed on a missing keyring', async () => {
    const store = new FakeStore();
    const keyringState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store,
          keyring: new Map(),
          acceptanceState: keyringState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
        }),
      'GATE_KEYRING_EMPTY',
    );
  });

  it('fails closed on transport write and read failures', async () => {
    const writeFailure = new FakeStore();
    writeFailure.writeError = new Error('permission denied');
    const writeState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: writeFailure,
          keyring,
          acceptanceState: writeState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
        }),
      'GATE_STORE_ERROR',
    );

    const listFailure = new FakeStore();
    listFailure.listError = new Error('permission denied');
    const clock = sleeper();
    const listState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: listFailure,
          keyring,
          acceptanceState: listState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_STORE_ERROR',
    );

    const scanFailure = new FakeStore();
    scanFailure.listErrorAfter = 4;
    const scanState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: scanFailure,
          keyring,
          acceptanceState: scanState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_STORE_ERROR',
    );
  });

  it('fails closed when the accepted sequence cannot be persisted', async () => {
    const store = new FakeStore();
    store.signOnWrite = (challenge) => successAttestation(challenge);
    const state = {
      read: async (): Promise<number> => 0,
      accept: async (): Promise<void> => {
        throw new ConsumerAcceptanceStateError(
          'STATE_NOT_MONOTONIC',
          'cannot persist',
        );
      },
    } as unknown as ConsumerAcceptanceState;
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store,
          keyring,
          acceptanceState: state,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
        }),
      'GATE_SEQUENCE_ERROR',
    );
  });

  it('ignores a valid success that appears only during the signed-failure scan', async () => {
    const store = new FakeStore();
    let challenge: PolicyChallenge | undefined;
    store.signOnWrite = (value) => {
      challenge = value;
      return undefined;
    };
    let calls = 0;
    store.listAttestations = async (): Promise<readonly PolicyAttestation[]> => {
      calls += 1;
      if (calls <= 3) {
        return [];
      }
      return challenge === undefined ? [] : [successAttestation(challenge)];
    };
    const clock = sleeper();
    const scanState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store,
          keyring,
          acceptanceState: scanState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_TIMEOUT',
    );
  });

  it('records one bounded metric outcome per gate result', async () => {
    const inc = vi.spyOn(policyAttestationTotal, 'inc');
    const successStore = new FakeStore();
    successStore.signOnWrite = (challenge) => successAttestation(challenge);
    await runPolicyAttestationGate({
      store: successStore,
      keyring,
      acceptanceState: await acceptanceState(0),
      expected: binding,
      replicaId: 'replica-1',
      consumerInstanceId: INSTANCE,
      timing,
      now: () => NOW,
    });
    expect(inc).toHaveBeenLastCalledWith({ result: 'success' });

    const failureStore = new FakeStore();
    failureStore.signOnWrite = (challenge) => failureAttestation(challenge);
    const clock = sleeper();
    const failureState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: failureStore,
          keyring,
          acceptanceState: failureState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_SIGNED_FAILURE',
    );
    expect(inc).toHaveBeenLastCalledWith({ result: 'failure' });

    const timeoutState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: new FakeStore(),
          keyring,
          acceptanceState: timeoutState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
          monotonicNow: clock.now,
          sleeper: clock.sleeper,
          timeoutMs: 20,
          pollIntervalMs: 10,
        }),
      'GATE_TIMEOUT',
    );
    expect(inc).toHaveBeenLastCalledWith({ result: 'timeout' });

    const errorState = await acceptanceState(0);
    await expectGateCode(
      () =>
        runPolicyAttestationGate({
          store: new FakeStore(),
          keyring: new Map(),
          acceptanceState: errorState,
          expected: binding,
          replicaId: 'replica-1',
          consumerInstanceId: INSTANCE,
          timing,
          now: () => NOW,
        }),
      'GATE_KEYRING_EMPTY',
    );
    expect(inc).toHaveBeenLastCalledWith({ result: 'error' });
  });
});
