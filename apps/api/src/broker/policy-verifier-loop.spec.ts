import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PolicySequenceState,
  PolicyVerifierLock,
  PolicyVerifierLoop,
  PolicyVerifierStateError,
  VerificationTimeoutError,
  withVerificationTimeout,
  type PolicyVerifierAuditEvent,
  type PolicyVerifierIterationResult,
  type PolicyVerifierTimers,
} from './policy-verifier-loop.js';
import { PolicyChallengeStore } from './policy-challenge-store.js';
import {
  PolicyProbeError,
  createPolicyChallenge,
  signPolicyAttestation,
  verifyPolicyAttestation,
  type PolicyAttestationTiming,
  type PolicyBinding,
  type PolicyChallenge,
} from './policy-attestation.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const INSTANCE = '11111111-1111-4111-8111-111111111111';
const INSTANCE_TWO = '11111111-1111-4111-8111-111111111112';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';
const CHALLENGE_ID_TWO = '22222222-2222-4222-8222-222222222223';
const CHALLENGE_ID_THREE = '22222222-2222-4222-8222-222222222224';

const binding: PolicyBinding = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

const { privateKey, publicKey } = generateKeyPairSync('ed25519');

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'policy-verifier-'));
  directories.push(root);
  return root;
}

interface Fixture {
  readonly root: string;
  readonly store: PolicyChallengeStore;
  readonly sequence: PolicySequenceState;
  readonly lock: PolicyVerifierLock;
  readonly loop: PolicyVerifierLoop;
  readonly audit: PolicyVerifierAuditEvent[];
}

function challenge(
  id = CHALLENGE_ID,
  instanceId = INSTANCE,
  expected: PolicyBinding = binding,
  now = NOW,
): PolicyChallenge {
  return createPolicyChallenge(
    { consumerInstanceId: instanceId, replicaId: 'replica-1', expected },
    { now, nonce: () => Buffer.alloc(32, 7), id: () => id },
  );
}

async function fixture(
  options: {
    readonly probe?: (request: unknown) => Promise<PolicyBinding>;
    readonly now?: () => Date;
    readonly monotonicNow?: () => number;
    readonly timing?: Partial<PolicyAttestationTiming>;
    readonly maxChallengesPerIteration?: number;
    readonly timers?: PolicyVerifierTimers;
    readonly audit?: (event: PolicyVerifierAuditEvent) => void | Promise<void>;
    readonly initializeSequence?: boolean;
    readonly storeOptions?: ConstructorParameters<typeof PolicyChallengeStore>[2];
  } = {},
): Promise<Fixture> {
  const root = tempRoot();
  const store = new PolicyChallengeStore(
    join(root, 'challenges'),
    join(root, 'attestations'),
    options.storeOptions,
  );
  await store.initialize();
  const sequence = new PolicySequenceState(join(root, 'sequence.json'));
  if (options.initializeSequence !== false) {
    await sequence.initialize();
  }
  const lock = new PolicyVerifierLock(join(root, 'verifier.lock'));
  const audit: PolicyVerifierAuditEvent[] = [];
  const loop = new PolicyVerifierLoop({
    store,
    sequence,
    lock,
    keyId: 'key-1',
    privateKey,
    config: {
      expected: binding,
      ...(options.maxChallengesPerIteration === undefined
        ? {}
        : { maxChallengesPerIteration: options.maxChallengesPerIteration }),
      timing: {
        verifierIntervalMs: 10_000,
        verificationTimeoutMs: 1_000,
        attestationTtlMs: 90_000,
        challengeLifetimeMs: 120_000,
        startupWaitMs: 90_000,
        watchdogMs: 5_000,
        clockSkewMs: 5_000,
        ...options.timing,
      },
    },
    probe:
      options.probe ??
      (async () => binding),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.monotonicNow === undefined
      ? {}
      : { monotonicNow: options.monotonicNow }),
    ...(options.timers === undefined ? {} : { timers: options.timers }),
    audit: {
      record: async (event) => {
        audit.push(event);
        if (options.audit !== undefined) {
          await options.audit(event);
        }
      },
    },
  });
  return { root, store, sequence, lock, loop, audit };
}

function fakeTimers(): {
  readonly timers: PolicyVerifierTimers;
  fire(): void;
  cleared(): boolean;
} {
  let callback: (() => void) | undefined;
  const handle = { timer: true };
  let wasCleared = false;
  return {
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (value) => clearTimeout(value as NodeJS.Timeout),
      setInterval: (fn) => {
        callback = fn;
        return handle;
      },
      clearInterval: (value) => {
        wasCleared = value === handle;
      },
    },
    fire: () => callback?.(),
    cleared: () => wasCleared,
  };
}

function expectStateCode(run: () => Promise<unknown>, code: string): Promise<void> {
  return run().then(
    () => {
      throw new Error('expected a PolicyVerifierStateError');
    },
    (error: unknown) => {
      expect(error).toBeInstanceOf(PolicyVerifierStateError);
      expect((error as PolicyVerifierStateError).code).toBe(code);
    },
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 1_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('timed out waiting for the verifier condition');
    }
    await sleep(10);
  }
}

async function started(fixtureValue: Fixture): Promise<Fixture> {
  await fixtureValue.loop.start();
  return fixtureValue;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('durable sequence state', () => {
  it('rejects a non-0600 constructor mode', () => {
    expect(() => new PolicySequenceState(join(tempRoot(), 'sequence.json'), 0o644)).toThrow(
      /0600/,
    );
  });

  it('initialises, reads and writes a 0600 state file', async () => {
    const root = tempRoot();
    const path = join(root, 'sequence.json');
    const state = new PolicySequenceState(path);
    await state.initialize();
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await state.read()).toBe(0);
    await state.write(7);
    expect(await state.read()).toBe(7);
  });

  it('refuses to re-initialise or accept an invalid initial value', async () => {
    const root = tempRoot();
    const path = join(root, 'sequence.json');
    const state = new PolicySequenceState(path);
    await expectStateCode(() => state.initialize(-1), 'SEQUENCE_CORRUPT');
    await expectStateCode(() => state.initialize(1.5), 'SEQUENCE_CORRUPT');
    await state.initialize();
    await expectStateCode(() => state.initialize(), 'SEQUENCE_EXISTS');
  });

  it('refuses to initialize over a symlink', async () => {
    const root = tempRoot();
    const target = join(root, 'target.json');
    writeFileSync(target, '{"sequence":1}', { mode: 0o600 });
    const link = join(root, 'link.json');
    symlinkSync(target, link);
    await expectStateCode(
      () => new PolicySequenceState(link).initialize(),
      'SEQUENCE_CORRUPT',
    );
  });

  it('resolves idle after every queued allocation wrote durably', async () => {
    const root = tempRoot();
    const state = new PolicySequenceState(join(root, 'sequence.json'));
    await state.initialize();
    const first = state.allocate();
    const second = state.allocate();
    await state.idle();
    expect(await state.read()).toBe(2);
    expect((await Promise.all([first, second])).sort((a, b) => a - b)).toEqual([
      1, 2,
    ]);
  });

  it('fails closed when the state is missing, corrupt or oversized', async () => {
    const root = tempRoot();
    const path = join(root, 'sequence.json');
    const state = new PolicySequenceState(path);
    await expectStateCode(() => state.read(), 'SEQUENCE_MISSING');

    const cases: [string, string | Buffer, number?][] = [
      ['not json', '{'],
      ['wrong shape', '[]'],
      ['extra key', '{"sequence":1,"extra":2}'],
      ['missing key', '{}'],
      ['duplicate key', '{"sequence":1,"sequence":2}'],
      ['non-number', '{"sequence":"1"}'],
      ['negative', '{"sequence":-1}'],
      ['float', '{"sequence":1.5}'],
      ['oversized', `{"sequence":1,"pad":"${'x'.repeat(2_000)}"}`],
    ];
    for (const [, body] of cases) {
      rmSync(path, { force: true });
      writeFileSync(path, body, { mode: 0o600 });
      await expectStateCode(() => state.read(), 'SEQUENCE_CORRUPT');
      rmSync(path);
    }

    const directory = join(root, 'directory');
    mkdirSync(directory);
    await expectStateCode(
      () => new PolicySequenceState(directory).read(),
      'SEQUENCE_CORRUPT',
    );

    const target = join(root, 'target.json');
    writeFileSync(target, '{"sequence":1}');
    const link = join(root, 'link.json');
    symlinkSync(target, link);
    await expectStateCode(
      () => new PolicySequenceState(link).read(),
      'SEQUENCE_CORRUPT',
    );

    writeFileSync(path, '{"sequence":1}', { mode: 0o644 });
    await expectStateCode(() => state.read(), 'SEQUENCE_CORRUPT');
    for (const mode of [0o400, 0o640, 0o644]) {
      rmSync(path, { force: true });
      writeFileSync(path, '{"sequence":1}', { mode: 0o600 });
      chmodSync(path, mode);
      await expectStateCode(() => state.read(), 'SEQUENCE_CORRUPT');
    }
  });

  it.skipIf(process.platform !== 'linux')('rejects a FIFO sequence state', async () => {
    const root = tempRoot();
    const path = join(root, 'sequence.fifo');
    execFileSync('mkfifo', [path]);
    await expectStateCode(() => new PolicySequenceState(path).read(), 'SEQUENCE_CORRUPT');
  });

  it('surfaces a non-ENOENT stat error', async () => {
    const root = tempRoot();
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, 'x');
    await expect(
      new PolicySequenceState(join(blocker, 'sequence.json')).read(),
    ).rejects.toThrow(/ENOTDIR/);
  });

  it('rejects an invalid write', async () => {
    const root = tempRoot();
    const state = new PolicySequenceState(join(root, 'sequence.json'));
    await state.initialize();
    await expectStateCode(() => state.write(-1), 'SEQUENCE_CORRUPT');
    await expectStateCode(() => state.write(1.5), 'SEQUENCE_CORRUPT');
  });

  it('serialises concurrent allocations monotonically', async () => {
    const root = tempRoot();
    const state = new PolicySequenceState(join(root, 'sequence.json'));
    await state.initialize();
    const values = await Promise.all([
      state.allocate(),
      state.allocate(),
      state.allocate(),
    ]);
    expect(values.sort((left, right) => left - right)).toEqual([1, 2, 3]);
    expect(await state.read()).toBe(3);
  });

  it('fails closed on allocation when the state is missing or exhausted', async () => {
    const root = tempRoot();
    const path = join(root, 'sequence.json');
    const state = new PolicySequenceState(path);
    await expectStateCode(() => state.allocate(), 'SEQUENCE_MISSING');

    await state.initialize(Number.MAX_SAFE_INTEGER);
    await expectStateCode(() => state.allocate(), 'SEQUENCE_CORRUPT');
  });
});

describe('single-verifier lock', () => {
  it('acquires with an ownership token, refuses a concurrent owner and releases idempotently', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const lock = new PolicyVerifierLock(path, 1234);
    await lock.acquire();
    expect(lock.isHeld).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const record = JSON.parse(readFileSync(path, 'utf8')) as {
      pid: number;
      token: string;
      createdAt: string;
    };
    expect(record).toMatchObject({ pid: 1234 });
    expect(typeof record.token).toBe('string');
    expect(typeof record.createdAt).toBe('string');
    await expectStateCode(() => lock.acquire(), 'LOCK_HELD');
    await expectStateCode(
      () => new PolicyVerifierLock(path).acquire(),
      'LOCK_HELD',
    );
    await lock.release();
    expect(lock.isHeld).toBe(false);
    expect(existsSync(path)).toBe(false);
    await lock.release();
    await new PolicyVerifierLock(path).acquire();
    rmSync(path);
  });

  it('does not delete a replacement lock and tolerates an absent lock', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    await lock.acquire();
    const replacement = JSON.stringify({
      pid: 999,
      token: 'successor-token',
      createdAt: new Date().toISOString(),
    });
    writeFileSync(path, replacement, { mode: 0o600 });
    await lock.release();
    expect(readFileSync(path, 'utf8')).toBe(replacement);

    rmSync(path);
    const absent = new PolicyVerifierLock(path);
    await absent.acquire();
    rmSync(path);
    await absent.release();
  });

  it('ignores a malformed or oversized replacement lock on release', async () => {
    const root = tempRoot();
    for (const body of ['not json', '[]', 'x'.repeat(5_000)]) {
      const path = join(root, 'verifier.lock');
      rmSync(path, { force: true });
      const lock = new PolicyVerifierLock(path);
      await lock.acquire();
      writeFileSync(path, body, { mode: 0o600 });
      await lock.release();
      expect(existsSync(path)).toBe(true);
    }
  });

  it('treats a non-regular lock path as not owned and leaves it intact', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    await lock.acquire();
    rmSync(path);
    mkdirSync(path);
    await expect(lock.release()).resolves.toBeUndefined();
    expect(statSync(path).isDirectory()).toBe(true);
  });

  it('cleans up a partially-created lock when writing fails', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const lock = new PolicyVerifierLock(path, process.pid, () => {
      throw new Error('clock failure');
    });
    await expect(lock.acquire()).rejects.toThrow(/clock failure/);
    expect(lock.isHeld).toBe(false);
    expect(existsSync(path)).toBe(false);
  });

  it('restores a successor lock replaced between the read and rename', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const successor = JSON.stringify({
      pid: 999,
      token: 'successor-token',
      createdAt: new Date().toISOString(),
    });
    const lock = new PolicyVerifierLock(path, process.pid, () => new Date(), {
      beforeReleaseRename: async () => {
        writeFileSync(path, successor, { mode: 0o600 });
      },
    });
    await lock.acquire();
    await lock.release();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
      token: 'successor-token',
    });
    expect(readdirSync(root).filter((name) => name.startsWith('.release-'))).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0)('leaves an unreadable 000 replacement lock untouched', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    await lock.acquire();
    writeFileSync(path, 'replacement', { mode: 0o600 });
    chmodSync(path, 0o000);
    await expect(lock.release()).resolves.toBeUndefined();
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o000);
  });

  it('tolerates the lock disappearing before the atomic rename', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const lock = new PolicyVerifierLock(path, process.pid, () => new Date(), {
      beforeReleaseRename: async () => {
        rmSync(path);
      },
    });
    await lock.acquire();
    await expect(lock.release()).resolves.toBeUndefined();
    expect(existsSync(path)).toBe(false);
  });

  it('leaves a concurrent replacement intact when it wins the restore', async () => {
    const root = tempRoot();
    const path = join(root, 'verifier.lock');
    const lock = new PolicyVerifierLock(path, process.pid, () => new Date(), {
      beforeReleaseRename: async () => {
        writeFileSync(
          path,
          JSON.stringify({ pid: 1, token: 'first-replacement', createdAt: 'x' }),
          { mode: 0o600 },
        );
      },
      beforeRestore: async () => {
        writeFileSync(
          path,
          JSON.stringify({ pid: 2, token: 'second-replacement', createdAt: 'y' }),
          { mode: 0o600 },
        );
      },
    });
    await lock.acquire();
    await lock.release();
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
      token: 'second-replacement',
    });
    const tombstones = readdirSync(root).filter((name) =>
      name.startsWith('.release-'),
    );
    expect(tombstones).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(root, tombstones[0]!), 'utf8'))).toMatchObject({
      token: 'first-replacement',
    });
  });

  it('fails closed when the lock cannot be created', async () => {
    const root = tempRoot();
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, 'x');
    await expectStateCode(
      () => new PolicyVerifierLock(join(blocker, 'verifier.lock')).acquire(),
      'LOCK_FAILED',
    );
  });
});

describe('verification timeout helper', () => {
  it('resolves a completed operation and propagates its rejection', async () => {
    await expect(withVerificationTimeout(Promise.resolve('ok'), 100)).resolves.toBe(
      'ok',
    );
    await expect(
      withVerificationTimeout(Promise.reject(new Error('boom')), 100),
    ).rejects.toThrow(/boom/);
  });

  it('rejects with a bounded timeout error and ignores a late result', async () => {
    let resolveLate: ((value: string) => void) | undefined;
    const late = new Promise<string>((resolve) => {
      resolveLate = resolve;
    });
    await expect(withVerificationTimeout(late, 10)).rejects.toBeInstanceOf(
      VerificationTimeoutError,
    );
    resolveLate?.('late');
    await sleep(5);

    const lateRejection = new Promise<string>((_, reject) => {
      setTimeout(() => reject(new Error('late failure')), 20);
    });
    await expect(
      withVerificationTimeout(lateRejection, 5),
    ).rejects.toBeInstanceOf(VerificationTimeoutError);
    await sleep(30);
  });

  it('ignores a timeout callback that fires after the operation settled', async () => {
    let timeoutCallback: (() => void) | undefined;
    const handle = {};
    const result = await withVerificationTimeout(Promise.resolve('done'), 100, {
      setTimeout: (callback) => {
        timeoutCallback = callback;
        return handle;
      },
      clearTimeout: () => undefined,
    });
    expect(result).toBe('done');
    timeoutCallback?.();
  });
});

describe('verifier configuration', () => {
  it('rejects invalid configurations', async () => {
    const root = tempRoot();
    const store = new PolicyChallengeStore(
      join(root, 'challenges'),
      join(root, 'attestations'),
    );
    await store.initialize();
    const sequence = new PolicySequenceState(join(root, 'sequence.json'));
    await sequence.initialize();
    const lock = new PolicyVerifierLock(join(root, 'lock'));
    const base = {
      store,
      sequence,
      lock,
      keyId: 'key-1',
      privateKey,
      probe: async () => binding,
    };
    expect(
      () =>
        new PolicyVerifierLoop({
          ...base,
          config: { expected: { ...binding, queue: '' } },
        }),
    ).toThrow(/queue/);
    expect(
      () =>
        new PolicyVerifierLoop({
          ...base,
          config: { expected: binding, timing: { watchdogMs: 0 } },
        }),
    ).toThrow(/timing/);
    expect(
      () =>
        new PolicyVerifierLoop({
          ...base,
          config: { expected: binding, maxChallengesPerIteration: 0 },
        }),
    ).toThrow(/maxChallenges/);
  });
});

describe('verifier iterations', () => {
  it('requires start before an iteration and exposes the running state', async () => {
    const fixtureValue = await fixture();
    await expectStateCode(() => fixtureValue.loop.runOnce(), 'NOT_STARTED');
    expect(fixtureValue.loop.isRunning).toBe(false);
  });

  it('processes a challenge into a signed success attestation', async () => {
    const fixtureValue = await fixture({ now: () => NOW });
    await fixtureValue.store.writeChallenge(challenge());
    await started(fixtureValue);
    const result = await fixtureValue.loop.runOnce();
    expect(result).toMatchObject({ processed: 1, skipped: 0, overlapped: false });
    expect(fixtureValue.audit[0]).toMatchObject({
      type: 'attestation',
      challengeId: CHALLENGE_ID,
      consumerInstanceId: INSTANCE,
      replicaId: 'replica-1',
      sequence: 1,
      result: 'success',
    });
    expect(await fixtureValue.sequence.read()).toBe(1);
    const stored = (await fixtureValue.store.listAttestations())[0]!;
    expect(stored.result).toBe('success');
    expect(stored.sequence).toBe(1);
    expect(stored.expected).toEqual(binding);
    await expect(
      fixtureValue.store.readChallenge(CHALLENGE_ID),
    ).rejects.toThrow(/does not exist/);
  });

  it('binds a signed binding_mismatch failure to the challenge without disclosing config', async () => {
    let calls = 0;
    const fixtureValue = await fixture({
      now: () => NOW,
      probe: async () => {
        calls += 1;
        return binding;
      },
    });
    const challengeBinding = { ...binding, queue: 'other' };
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID, INSTANCE, challengeBinding),
    );
    await started(fixtureValue);
    const result = await fixtureValue.loop.runOnce();
    expect(calls).toBe(0);
    expect(result.processed).toBe(1);
    const stored = (await fixtureValue.store.listAttestations())[0]!;
    expect(stored).toMatchObject({
      result: 'failure',
      reason: 'binding_mismatch',
      observed: null,
      expected: challengeBinding,
    });
    expect(stored.expected).not.toEqual(binding);

    // The consumer can verify the verifier-produced failure end to end.
    const verified = verifyPolicyAttestation({
      attestation: stored,
      challenge: challenge(CHALLENGE_ID, INSTANCE, challengeBinding),
      keyring: new Map([['key-1', publicKey]]),
      lastAcceptedSequence: 0,
      now: NOW,
    });
    expect(verified).toMatchObject({
      valid: true,
      result: 'failure',
      reason: 'binding_mismatch',
    });
  });

  it('records a signed fingerprint mismatch when only the fingerprint differs', async () => {
    const fixtureValue = await fixture({
      now: () => NOW,
      probe: async () => ({ ...binding, policyFingerprint: 'b'.repeat(64) }),
    });
    await fixtureValue.store.writeChallenge(challenge());
    await started(fixtureValue);
    await fixtureValue.loop.runOnce();
    const stored = await fixtureValue.store.listAttestations();
    expect(stored[0]).toMatchObject({
      result: 'failure',
      reason: 'fingerprint_mismatch',
      observed: { ...binding, policyFingerprint: 'b'.repeat(64) },
    });
  });

  it('records a signed policy mismatch when a non-fingerprint field differs', async () => {
    const fixtureValue = await fixture({
      now: () => NOW,
      probe: async () => ({ ...binding, queue: 'different' }),
    });
    await fixtureValue.store.writeChallenge(challenge());
    await started(fixtureValue);
    await fixtureValue.loop.runOnce();
    expect((await fixtureValue.store.listAttestations())[0]).toMatchObject({
      result: 'failure',
      reason: 'policy_mismatch',
      expected: binding,
      observed: { ...binding, queue: 'different' },
    });
  });

  it('records bounded failures for a thrown, invalid or timed-out probe', async () => {
    const throwing = await fixture({
      now: () => NOW,
      probe: async () => {
        throw new Error('secret detail must not leak');
      },
    });
    await throwing.store.writeChallenge(challenge());
    await started(throwing);
    await throwing.loop.runOnce();
    expect((await throwing.store.listAttestations())[0]).toMatchObject({
      result: 'failure',
      reason: 'verification_error',
    });

    const invalid = await fixture({
      now: () => NOW,
      probe: async () => ({ environment: 'development' }) as unknown as PolicyBinding,
    });
    await invalid.store.writeChallenge(challenge());
    await started(invalid);
    await invalid.loop.runOnce();
    expect((await invalid.store.listAttestations())[0]).toMatchObject({
      reason: 'verification_error',
    });

    const timedOut = await fixture({
      now: () => NOW,
      timing: { verificationTimeoutMs: 10 },
      probe: () => new Promise<PolicyBinding>(() => undefined),
    });
    await timedOut.store.writeChallenge(challenge());
    await started(timedOut);
    await timedOut.loop.runOnce();
    expect((await timedOut.store.listAttestations())[0]).toMatchObject({
      reason: 'verification_timeout',
    });

    for (const reason of [
      'broker_unreachable',
      'policy_missing',
      'policy_mismatch',
      'fingerprint_mismatch',
    ] as const) {
      const probeFailure = await fixture({
        now: () => NOW,
        probe: async () => {
          throw new PolicyProbeError(reason);
        },
      });
      await probeFailure.store.writeChallenge(challenge());
      await started(probeFailure);
      await probeFailure.loop.runOnce();
      expect((await probeFailure.store.listAttestations())[0]).toMatchObject({
        result: 'failure',
        reason,
      });
    }
  });

  it('removes expired challenges during cleanup and skips future-dated ones', async () => {
    const fixtureValue = await fixture({ now: () => NOW });
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID, INSTANCE, binding, new Date('2020-01-01T00:00:00.000Z')),
    );
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID_TWO, INSTANCE_TWO, binding, new Date(NOW.getTime() + 60_000)),
    );
    await started(fixtureValue);
    const result = await fixtureValue.loop.runOnce();
    // The pre-list cleanup already removed the expired challenge; only the
    // future-dated challenge reaches the bounded skip path.
    expect(result).toMatchObject({ processed: 0, skipped: 1 });
    expect(result.outcomes.map((outcome) => outcome.skipReason)).toEqual([
      'future_timestamp',
    ]);
    expect(await fixtureValue.store.listChallenges()).toEqual([]);
    expect(await fixtureValue.store.listAttestations()).toEqual([]);
  });

  it('skips and removes a challenge that expires between cleanup and processing', async () => {
    let calls = 0;
    const fixtureValue = await fixture({
      now: () => {
        calls += 1;
        return calls === 1 ? NOW : new Date(NOW.getTime() + 200_000);
      },
    });
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID, INSTANCE, binding, NOW),
    );
    await started(fixtureValue);
    const result = await fixtureValue.loop.runOnce();
    expect(result).toMatchObject({ processed: 0, skipped: 1 });
    expect(result.outcomes.map((outcome) => outcome.skipReason)).toEqual([
      'expired',
    ]);
    expect(await fixtureValue.store.listChallenges()).toEqual([]);
  });

  it('runs bounded cleanup before listing so expired attestations do not accumulate', async () => {
    const fixtureValue = await fixture({
      now: () => new Date(NOW.getTime() + 100_000),
      storeOptions: { now: () => NOW.getTime() },
    });
    const challengeValue = challenge();
    await fixtureValue.store.writeAttestation(
      signPolicyAttestation(
        {
          challenge: challengeValue,
          expected: binding,
          sequence: 1,
          result: 'success',
          observed: binding,
          keyId: 'key-1',
          now: NOW,
          id: '44444444-4444-4444-8444-444444444444',
        },
        privateKey,
      ),
    );
    await started(fixtureValue);
    const result = await fixtureValue.loop.runOnce();
    expect(result.processed).toBe(0);
    expect(await fixtureValue.store.listAttestations()).toEqual([]);
  });

  it('skips a challenge longer than the configured lifetime and accepts the control', async () => {
    const longLived = await fixture({ now: () => NOW });
    const longChallenge = createPolicyChallenge(
      { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
      {
        now: NOW,
        nonce: () => Buffer.alloc(32, 7),
        id: () => CHALLENGE_ID,
        timing: { challengeLifetimeMs: 121_000, attestationTtlMs: 90_000 },
      },
    );
    await longLived.store.writeChallenge(longChallenge);
    await started(longLived);
    const skipped = await longLived.loop.runOnce();
    expect(skipped).toMatchObject({ processed: 0, skipped: 1 });
    expect(skipped.outcomes.map((outcome) => outcome.skipReason)).toEqual([
      'lifetime_exceeded',
    ]);
    expect(await longLived.store.listAttestations()).toEqual([]);

    const control = await fixture({ now: () => NOW });
    await control.store.writeChallenge(challenge());
    await started(control);
    expect((await control.loop.runOnce()).processed).toBe(1);
  });

  it('skips and removes a challenge that expires during a slow probe', async () => {
    let calls = 0;
    const fixtureValue = await fixture({
      now: () => {
        calls += 1;
        return calls <= 2 ? NOW : new Date(NOW.getTime() + 130_000);
      },
      probe: async () => binding,
    });
    await fixtureValue.store.writeChallenge(challenge());
    await started(fixtureValue);
    const result = await fixtureValue.loop.runOnce();
    expect(result).toMatchObject({ processed: 0, skipped: 1 });
    expect(result.outcomes.map((outcome) => outcome.skipReason)).toEqual(['expired']);
    expect(await fixtureValue.store.listAttestations()).toEqual([]);
    expect(await fixtureValue.store.listChallenges()).toEqual([]);
  });

  it('records only the bounded failure code for a sensitive probe exception', async () => {
    const fixtureValue = await fixture({
      now: () => NOW,
      probe: async () => {
        throw new Error('secret-token-123 payload');
      },
    });
    await fixtureValue.store.writeChallenge(challenge());
    await started(fixtureValue);
    await fixtureValue.loop.runOnce();
    expect(fixtureValue.audit).toContainEqual(
      expect.objectContaining({
        type: 'attestation',
        result: 'failure',
        reason: 'verification_error',
      }),
    );
    expect(JSON.stringify(fixtureValue.audit)).not.toContain('secret-token-123');
    expect(JSON.stringify(fixtureValue.audit)).not.toContain('payload');
  });

  it('survives multiple attestation expiry windows without wedging', async () => {
    let loopNow = NOW;
    const fixtureValue = await fixture({
      now: () => loopNow,
      storeOptions: { maxFiles: 1, now: () => NOW.getTime() },
    });
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID, INSTANCE, binding, NOW),
    );
    await started(fixtureValue);
    await fixtureValue.loop.runOnce();
    expect((await fixtureValue.store.listAttestations()).map((item) => item.sequence)).toEqual([
      1,
    ]);

    loopNow = new Date(NOW.getTime() + 100_000);
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID_TWO, INSTANCE_TWO, binding, NOW),
    );
    await fixtureValue.loop.runOnce();
    expect((await fixtureValue.store.listAttestations()).map((item) => item.sequence)).toEqual([
      2,
    ]);

    loopNow = new Date(NOW.getTime() + 200_000);
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID_THREE, INSTANCE, binding, loopNow),
    );
    await fixtureValue.loop.runOnce();
    expect((await fixtureValue.store.listAttestations()).map((item) => item.sequence)).toEqual([
      3,
    ]);
  });

  it('bounds the number of challenges processed per iteration', async () => {
    const fixtureValue = await fixture({
      now: () => NOW,
      maxChallengesPerIteration: 2,
    });
    for (const [id, instance] of [
      [CHALLENGE_ID, INSTANCE],
      [CHALLENGE_ID_TWO, INSTANCE],
      [CHALLENGE_ID_THREE, INSTANCE_TWO],
    ] as const) {
      await fixtureValue.store.writeChallenge(challenge(id, instance));
    }
    await started(fixtureValue);
    expect((await fixtureValue.loop.runOnce()).processed).toBe(2);
    expect(await fixtureValue.store.listChallenges()).toHaveLength(1);
    await fixtureValue.loop.runOnce();
    expect(await fixtureValue.store.listChallenges()).toHaveLength(0);
  });

  it('reports overlapping iterations instead of running two at once', async () => {
    let release: ((value: PolicyBinding) => void) | undefined;
    let probeStarted = false;
    const fixtureValue = await fixture({
      now: () => NOW,
      probe: () => {
        probeStarted = true;
        return new Promise<PolicyBinding>((resolve) => {
          release = resolve;
        });
      },
    });
    await fixtureValue.store.writeChallenge(challenge());
    await started(fixtureValue);
    const first = fixtureValue.loop.runOnce();
    await waitUntil(() => probeStarted);
    const second = await fixtureValue.loop.runOnce();
    expect(second).toMatchObject({ overlapped: true, processed: 0 });
    release?.(binding);
    await first;
  });

  it('emits a slow-iteration status event', async () => {
    const fixtureValue = await fixture({
      now: () => NOW,
      timing: { watchdogMs: 1 },
      probe: async () => {
        await sleep(10);
        return binding;
      },
    });
    await fixtureValue.store.writeChallenge(challenge());
    await started(fixtureValue);
    await fixtureValue.loop.runOnce();
    expect(fixtureValue.audit.some((event) => event.type === 'slow')).toBe(true);
  });

  it('fails closed when the sequence state becomes missing or corrupt', async () => {
    const missing = await fixture({ now: () => NOW });
    await missing.store.writeChallenge(challenge());
    await started(missing);
    rmSync(join(missing.root, 'sequence.json'));
    await expectStateCode(() => missing.loop.runOnce(), 'SEQUENCE_MISSING');
    expect(await missing.store.listAttestations()).toEqual([]);

    const corrupt = await fixture({ now: () => NOW });
    await corrupt.store.writeChallenge(challenge());
    await started(corrupt);
    writeFileSync(join(corrupt.root, 'sequence.json'), 'not json');
    await expectStateCode(() => corrupt.loop.runOnce(), 'SEQUENCE_CORRUPT');
    expect(await corrupt.store.listAttestations()).toEqual([]);
  });
});

describe('loop lifecycle and startup wait', () => {
  it('starts once, schedules iterations and releases the lock on stop', async () => {
    const clock = fakeTimers();
    const fixtureValue = await fixture({ now: () => NOW, timers: clock.timers });
    await fixtureValue.store.writeChallenge(challenge());
    await fixtureValue.loop.start();
    expect(fixtureValue.loop.isRunning).toBe(true);
    expect(fixtureValue.lock.isHeld).toBe(true);
    await expectStateCode(() => fixtureValue.loop.start(), 'ALREADY_STARTED');
    clock.fire();
    await waitUntil(() =>
      fixtureValue.audit.some((event) => event.type === 'attestation'),
    );
    expect(fixtureValue.audit.some((event) => event.type === 'attestation')).toBe(
      true,
    );
    await fixtureValue.loop.stop();
    expect(fixtureValue.loop.isRunning).toBe(false);
    expect(clock.cleared()).toBe(true);
    expect(fixtureValue.lock.isHeld).toBe(false);
    await fixtureValue.loop.stop();
  });

  it('releases the lock and fails closed when sequence state is missing at start', async () => {
    const clock = fakeTimers();
    const fixtureValue = await fixture({
      initializeSequence: false,
      timers: clock.timers,
    });
    await expectStateCode(() => fixtureValue.loop.start(), 'SEQUENCE_MISSING');
    expect(fixtureValue.lock.isHeld).toBe(false);
    await fixtureValue.sequence.initialize();
    await fixtureValue.loop.start();
    await fixtureValue.loop.stop();
  });

  it('emits a bounded iteration error when a scheduled run fails', async () => {
    const clock = fakeTimers();
    const fixtureValue = await fixture({
      now: () => NOW,
      timers: clock.timers,
    });
    await fixtureValue.loop.start();
    await fixtureValue.store.writeChallenge(challenge());
    rmSync(join(fixtureValue.root, 'sequence.json'));
    clock.fire();
    await waitUntil(() =>
      fixtureValue.audit.some(
        (event) =>
          event.type === 'iteration_error' && event.code === 'SEQUENCE_MISSING',
      ),
    );
    expect(fixtureValue.audit).toContainEqual({
      type: 'iteration_error',
      code: 'SEQUENCE_MISSING',
    });
    await fixtureValue.loop.stop();
  });

  it('classifies a non-state iteration error as a bounded generic code', async () => {
    const clock = fakeTimers();
    const fixtureValue = await fixture({
      now: () => NOW,
      timers: clock.timers,
    });
    await fixtureValue.loop.start();
    const challengeDir = join(fixtureValue.root, 'challenges');
    rmSync(challengeDir, { recursive: true, force: true });
    writeFileSync(challengeDir, 'blocker');
    clock.fire();
    await waitUntil(() =>
      fixtureValue.audit.some(
        (event) =>
          event.type === 'iteration_error' && event.code === 'ITERATION_FAILED',
      ),
    );
    expect(fixtureValue.audit).toContainEqual({
      type: 'iteration_error',
      code: 'ITERATION_FAILED',
    });
    await fixtureValue.loop.stop();
  });

  it('swallows a failing audit hook during a scheduled iteration error', async () => {
    const clock = fakeTimers();
    const fixtureValue = await fixture({
      now: () => NOW,
      timers: clock.timers,
      audit: (event) => {
        if (event.type === 'iteration_error') {
          throw new Error('audit sink unavailable');
        }
      },
    });
    await fixtureValue.loop.start();
    await fixtureValue.store.writeChallenge(challenge());
    rmSync(join(fixtureValue.root, 'sequence.json'));
    clock.fire();
    await sleep(100);
    expect(fixtureValue.audit).toContainEqual({
      type: 'iteration_error',
      code: 'SEQUENCE_MISSING',
    });
    await fixtureValue.loop.stop();
  });

  it('stop waits for an in-flight sequence allocation before releasing the lock', async () => {
    let releaseAllocation: (() => void) | undefined;
    let allocationStarted = false;
    const fixtureValue = await fixture({ now: () => NOW });
    const original = fixtureValue.sequence.allocate.bind(fixtureValue.sequence);
    fixtureValue.sequence.allocate = async () => {
      allocationStarted = true;
      await new Promise<void>((resolve) => {
        releaseAllocation = resolve;
      });
      return original();
    };
    await fixtureValue.store.writeChallenge(challenge());
    await fixtureValue.loop.start();
    const iteration = fixtureValue.loop.runOnce();
    await waitUntil(() => allocationStarted);

    let stopped = false;
    const stopping = fixtureValue.loop.stop().then(() => {
      stopped = true;
    });
    await sleep(20);
    expect(stopped).toBe(false);
    expect(fixtureValue.lock.isHeld).toBe(true);

    releaseAllocation?.();
    await iteration;
    await stopping;
    expect(stopped).toBe(true);
    expect(fixtureValue.lock.isHeld).toBe(false);
    expect(await fixtureValue.sequence.read()).toBe(1);
  });

  it('fails closed on lock contention without allocating or signing', async () => {
    const first = await fixture({ now: () => NOW });
    const secondSequence = new PolicySequenceState(join(first.root, 'sequence-2.json'));
    await secondSequence.initialize();
    const second = new PolicyVerifierLoop({
      store: first.store,
      sequence: secondSequence,
      lock: new PolicyVerifierLock(join(first.root, 'verifier.lock')),
      keyId: 'key-1',
      privateKey,
      config: { expected: binding },
      probe: async () => binding,
      now: () => NOW,
    });
    await first.loop.start();
    await expectStateCode(() => second.start(), 'LOCK_HELD');
    expect(await secondSequence.read()).toBe(0);
    expect(await first.store.listAttestations()).toEqual([]);
    await first.loop.stop();
  });

  it('fails closed at start on corrupt or loosened sequence state', async () => {
    const clock = fakeTimers();
    const fixtureValue = await fixture({
      initializeSequence: false,
      timers: clock.timers,
    });
    const path = join(fixtureValue.root, 'sequence.json');
    for (const body of ['not json', '{"sequence":1}']) {
      if (body === '{"sequence":1}') {
        writeFileSync(path, body, { mode: 0o600 });
        chmodSync(path, 0o644);
      } else {
        writeFileSync(path, body, { mode: 0o600 });
      }
      await expectStateCode(() => fixtureValue.loop.start(), 'SEQUENCE_CORRUPT');
      expect(fixtureValue.lock.isHeld).toBe(false);
      expect(await fixtureValue.store.listAttestations()).toEqual([]);
    }
  });

  it('stop waits for an in-flight probe and sequence write before releasing the lock', async () => {
    let releaseProbe: ((value: PolicyBinding) => void) | undefined;
    let probeStarted = false;
    const fixtureValue = await fixture({
      now: () => NOW,
      probe: () => {
        probeStarted = true;
        return new Promise<PolicyBinding>((resolve) => {
          releaseProbe = resolve;
        });
      },
    });
    await fixtureValue.store.writeChallenge(challenge());
    await fixtureValue.loop.start();
    const iteration = fixtureValue.loop.runOnce();
    await waitUntil(() => probeStarted);

    let stopped = false;
    const stopping = fixtureValue.loop.stop().then(() => {
      stopped = true;
    });
    await sleep(20);
    expect(stopped).toBe(false);
    expect(fixtureValue.lock.isHeld).toBe(true);

    releaseProbe?.(binding);
    await iteration;
    await stopping;
    expect(stopped).toBe(true);
    expect(fixtureValue.lock.isHeld).toBe(false);
    expect(await fixtureValue.sequence.read()).toBe(1);

    // A successor observes a higher sequence and no duplicate.
    await fixtureValue.store.writeChallenge(
      challenge(CHALLENGE_ID_TWO, INSTANCE_TWO),
    );
    const successor = new PolicyVerifierLoop({
      store: fixtureValue.store,
      sequence: fixtureValue.sequence,
      lock: new PolicyVerifierLock(join(fixtureValue.root, 'verifier.lock')),
      keyId: 'key-1',
      privateKey,
      config: { expected: binding },
      probe: async () => binding,
      now: () => NOW,
    });
    await successor.start();
    await successor.runOnce();
    await successor.stop();
    expect(await fixtureValue.sequence.read()).toBe(2);
  });

  it('runs iterations without an audit hook and with default clocks', async () => {
    const root = tempRoot();
    const store = new PolicyChallengeStore(
      join(root, 'challenges'),
      join(root, 'attestations'),
    );
    await store.initialize();
    const sequence = new PolicySequenceState(join(root, 'sequence.json'));
    await sequence.initialize();
    const lock = new PolicyVerifierLock(join(root, 'lock'));
    const loop = new PolicyVerifierLoop({
      store,
      sequence,
      lock,
      keyId: 'key-1',
      privateKey,
      config: { expected: binding },
      probe: async () => binding,
    });
    await store.writeChallenge(
      challenge(CHALLENGE_ID, INSTANCE, binding, new Date()),
    );
    await loop.start();
    const result: PolicyVerifierIterationResult = await loop.runOnce();
    expect(result.processed).toBe(1);
    await loop.stop();
  });
});
