import { generateKeyPairSync } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PolicyGateError,
  type PolicyConsumerGateDependencies,
  type PolicyConsumerGateResult,
} from './policy-consumer-gate.js';
import { ConsumerAcceptanceState } from './consumer-acceptance-state.js';
import { PolicyChallengeStore } from './policy-challenge-store.js';
import {
  runConsumerPolicyAttestationGate,
  type ConsumerGateStoreWithInit,
} from './policy-attestation-consumer-runtime.js';
import {
  signPolicyAttestation,
  type PolicyAttestation,
  type PolicyBinding,
  type PolicyChallenge,
} from './policy-attestation.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const ATTESTATION_ID = '33333333-3333-4333-8333-333333333333';

const binding: PolicyBinding = {
  environment: 'test',
  brokerCluster: 'rabbit@test',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keyring = new Map([['key-1', publicKey]]);

class SigningStore implements ConsumerGateStoreWithInit {
  readonly attestations: PolicyAttestation[] = [];
  initialized = false;

  async initialize(): Promise<void> {
    this.initialized = true;
  }

  async writeChallenge(challenge: PolicyChallenge): Promise<void> {
    this.attestations.push(
      signPolicyAttestation(
        {
          challenge,
          expected: binding,
          sequence: 7,
          result: 'success',
          observed: binding,
          keyId: 'key-1',
          now: new Date(challenge.issuedAt),
          id: ATTESTATION_ID,
        },
        privateKey,
      ),
    );
  }

  async listAttestations(): Promise<readonly PolicyAttestation[]> {
    return this.attestations;
  }
}

interface Fixture {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly repositoryRoot: string;
}

const directories: string[] = [];

async function fixture(): Promise<Fixture> {
  const root = mkdtempSync(join(tmpdir(), 'consumer-runtime-'));
  directories.push(root);
  const challenges = join(root, 'challenges');
  const attestations = join(root, 'attestations');
  const keys = join(root, 'keys');
  const consumer = join(root, 'consumer');
  for (const directory of [challenges, attestations, keys, consumer]) {
    mkdirSync(directory, { mode: 0o700 });
    chmodSync(directory, 0o700);
  }
  const keyringPath = join(keys, 'keyring.json');
  writeFileSync(
    keyringPath,
    JSON.stringify({
      keys: [
        {
          keyId: 'key-1',
          publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        },
      ],
    }),
    { mode: 0o644 },
  );
  chmodSync(keyringPath, 0o644);
  const statePath = join(consumer, 'accepted.json');
  await new ConsumerAcceptanceState(statePath).initialize(0);
  return {
    root,
    repositoryRoot: join(root, 'repository'),
    env: {
      NODE_ENV: 'test',
      POLICY_ATTESTATION_SAME_UID: 'true',
      POLICY_ATTESTATION_ENVIRONMENT: binding.environment,
      POLICY_ATTESTATION_BROKER_CLUSTER: binding.brokerCluster,
      POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: binding.policyFingerprint,
      POLICY_ATTESTATION_CHALLENGE_DIR: challenges,
      POLICY_ATTESTATION_ATTESTATION_DIR: attestations,
      POLICY_ATTESTATION_KEYRING_FILE: keyringPath,
      POLICY_ATTESTATION_CONSUMER_STATE_FILE: statePath,
      POLICY_ATTESTATION_REPLICA_ID: 'replica-1',
    },
  };
}

const fakeResult = (sequence: number): PolicyConsumerGateResult => ({
  attestation: {
    sequence,
  } as PolicyAttestation,
  sequence,
});

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('consumer policy-attestation runtime', () => {
  it('loads the public keyring, initializes state and runs the real gate', async () => {
    const { env, repositoryRoot } = await fixture();
    const store = new SigningStore();
    const result = await runConsumerPolicyAttestationGate({
      env,
      repositoryRoot,
      createStore: () => store,
    });
    expect(store.initialized).toBe(true);
    expect(result.result.sequence).toBe(7);
    expect(result.config.replicaId).toBe('replica-1');
  });

  it('passes every injected dependency to the gate', async () => {
    const { env, repositoryRoot } = await fixture();
    const store = new SigningStore();
    const state = new ConsumerAcceptanceState(join(directories.at(-1)!, 'consumer', 'accepted.json'));
    const audit = vi.fn();
    const now = () => NOW;
    const monotonicNow = () => 1;
    const sleeper = { sleep: vi.fn(async () => undefined) };
    const runGate = vi.fn(
      async (
        dependencies: PolicyConsumerGateDependencies,
      ): Promise<PolicyConsumerGateResult> => {
        expect(dependencies.store).toBe(store);
        expect(dependencies.acceptanceState).toBe(state);
        expect(dependencies.keyring).toBe(keyring);
        expect(dependencies.audit).toBe(audit);
        expect(dependencies.now).toBe(now);
        expect(dependencies.monotonicNow).toBe(monotonicNow);
        expect(dependencies.sleeper).toBe(sleeper);
        return fakeResult(3);
      },
    );
    const result = await runConsumerPolicyAttestationGate({
      env,
      repositoryRoot,
      loadKeyring: async () => keyring,
      createStore: () => store,
      createState: () => state,
      runGate,
      now,
      monotonicNow,
      sleeper,
      audit,
    });
    expect(result.result.sequence).toBe(3);
    expect(runGate).toHaveBeenCalledOnce();
  });

  it('creates the real store and acceptance state by default', async () => {
    const { env, repositoryRoot } = await fixture();
    const runGate = vi.fn(
      async (
        dependencies: PolicyConsumerGateDependencies,
      ): Promise<PolicyConsumerGateResult> => {
        expect(dependencies.store).toBeInstanceOf(PolicyChallengeStore);
        expect(dependencies.acceptanceState).toBeInstanceOf(ConsumerAcceptanceState);
        return fakeResult(2);
      },
    );
    const result = await runConsumerPolicyAttestationGate({
      env,
      repositoryRoot,
      runGate,
    });
    expect(result.result.sequence).toBe(2);
  });

  it('fails closed on an access-contract mismatch before loading keys', async () => {
    const { env, repositoryRoot } = await fixture();
    chmodSync(env['POLICY_ATTESTATION_CHALLENGE_DIR']!, 0o755);
    const loadKeyring = vi.fn(async () => keyring);
    await expect(
      runConsumerPolicyAttestationGate({ env, repositoryRoot, loadKeyring }),
    ).rejects.toMatchObject({ code: 'DIRECTORY_MODE' });
    expect(loadKeyring).not.toHaveBeenCalled();
  });

  it('propagates keyring and gate failures', async () => {
    const { env, repositoryRoot } = await fixture();
    await expect(
      runConsumerPolicyAttestationGate({
        env,
        repositoryRoot,
        loadKeyring: async () => {
          throw new Error('keyring unreadable');
        },
      }),
    ).rejects.toThrow(/keyring unreadable/);
    await expect(
      runConsumerPolicyAttestationGate({
        env,
        repositoryRoot,
        createStore: () => new SigningStore(),
        loadKeyring: async () => keyring,
        runGate: async () => {
          throw new PolicyGateError('GATE_TIMEOUT', 'timed out');
        },
      }),
    ).rejects.toMatchObject({ code: 'GATE_TIMEOUT' });
  });
});
