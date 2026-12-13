import { generateKeyPairSync } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ChallengeRateLimiter,
  PolicyChallengeStore,
  PolicyChallengeStoreError,
  writeFileAtomically,
} from './policy-challenge-store.js';
import {
  createPolicyChallenge,
  signPolicyAttestation,
  type PolicyAttestation,
  type PolicyBinding,
  type PolicyChallenge,
} from './policy-attestation.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const INSTANCE = '11111111-1111-4111-8111-111111111111';
const INSTANCE_TWO = '11111111-1111-4111-8111-111111111112';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';
const CHALLENGE_ID_TWO = '22222222-2222-4222-8222-222222222223';
const CHALLENGE_ID_THREE = '22222222-2222-4222-8222-222222222220';
const ATTESTATION_ID = '33333333-3333-4333-8333-333333333333';

const binding: PolicyBinding = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

const { privateKey } = generateKeyPairSync('ed25519');

const directories: string[] = [];

function tempRoot(): { root: string; challenges: string; attestations: string } {
  const root = mkdtempSync(join(tmpdir(), 'policy-store-'));
  directories.push(root);
  return {
    root,
    challenges: join(root, 'challenges'),
    attestations: join(root, 'attestations'),
  };
}

async function store(
  options: ConstructorParameters<typeof PolicyChallengeStore>[2] = {},
): Promise<PolicyChallengeStore> {
  const paths = tempRoot();
  const instance = new PolicyChallengeStore(paths.challenges, paths.attestations, options);
  await instance.initialize();
  return instance;
}

function challenge(
  id = CHALLENGE_ID,
  instanceId = INSTANCE,
  now = NOW,
): PolicyChallenge {
  return createPolicyChallenge(
    { consumerInstanceId: instanceId, replicaId: 'replica-1', expected: binding },
    { now, nonce: () => Buffer.alloc(32, 7), id: () => id },
  );
}

function attestation(
  sequence = 1,
  id = ATTESTATION_ID,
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

async function expectStoreCode(
  operation: () => Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(PolicyChallengeStoreError);
    expect((error as PolicyChallengeStoreError).code).toBe(code);
    return;
  }
  throw new Error('expected a PolicyChallengeStoreError');
}

function tempFiles(directory: string): string[] {
  return readdirSync(directory).filter((name) => name.startsWith('.tmp-'));
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('store initialisation', () => {
  it('creates both directories with mode 0700 and re-initialises them', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(paths.challenges, paths.attestations);
    await instance.initialize();
    expect(statSync(paths.challenges).mode & 0o777).toBe(0o700);
    expect(statSync(paths.attestations).mode & 0o777).toBe(0o700);
    await expect(instance.initialize()).resolves.toBeUndefined();
  });

  it('creates nested directories recursively', async () => {
    const paths = tempRoot();
    const challenges = join(paths.root, 'nested', 'challenges');
    const attestations = join(paths.root, 'nested', 'attestations');
    const instance = new PolicyChallengeStore(challenges, attestations);
    await instance.initialize();
    expect(statSync(challenges).isDirectory()).toBe(true);
  });

  it('rejects a symlinked or non-directory store path', async () => {
    const paths = tempRoot();
    mkdirSync(paths.challenges, { mode: 0o700 });
    writeFileSync(paths.attestations, 'not a directory');
    await expectStoreCode(
      () => new PolicyChallengeStore(paths.challenges, paths.attestations).initialize(),
      'NOT_A_DIRECTORY',
    );

    const real = join(paths.root, 'real');
    mkdirSync(real, { mode: 0o700 });
    const link = join(paths.root, 'link');
    symlinkSync(real, link);
    await expectStoreCode(
      () => new PolicyChallengeStore(link, join(paths.root, 'ok')).initialize(),
      'SYMLINK',
    );
  });

  it('rejects a configured path whose parent resolves through a symlink', async () => {
    const paths = tempRoot();
    const real = join(paths.root, 'real');
    mkdirSync(real, { mode: 0o700 });
    const link = join(paths.root, 'link');
    symlinkSync(real, link);
    await expectStoreCode(
      () =>
        new PolicyChallengeStore(
          join(link, 'challenges'),
          join(link, 'attestations'),
        ).initialize(),
      'SYMLINK',
    );
  });

  it('fails closed before initialisation', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(paths.challenges, paths.attestations);
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'NOT_INITIALIZED');
    await expectStoreCode(
      () => instance.writeChallenge(challenge()),
      'NOT_INITIALIZED',
    );
    await expectStoreCode(() => instance.cleanupExpired(), 'NOT_INITIALIZED');
  });

  it('rejects a pre-existing world-accessible directory or wrong owner', async () => {
    const paths = tempRoot();
    mkdirSync(paths.challenges, { mode: 0o755 });
    chmodSync(paths.challenges, 0o755);
    await expectStoreCode(
      () => new PolicyChallengeStore(paths.challenges, paths.attestations).initialize(),
      'INSECURE_DIRECTORY',
    );

    const owned = tempRoot();
    await expectStoreCode(
      () =>
        new PolicyChallengeStore(owned.challenges, owned.attestations, {
          expectedUid: 123_456_789,
        }).initialize(),
      'INSECURE_DIRECTORY',
    );
  });

  it('initializes when the platform exposes no uid source', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'getuid');
    Object.defineProperty(process, 'getuid', { value: undefined, configurable: true });
    try {
      const paths = tempRoot();
      const instance = new PolicyChallengeStore(paths.challenges, paths.attestations);
      await instance.initialize();
      expect(statSync(paths.challenges).isDirectory()).toBe(true);
    } finally {
      if (descriptor !== undefined) {
        Object.defineProperty(process, 'getuid', descriptor);
      }
    }
  });

  it('surfaces a non-ENOENT directory stat error', async () => {
    const paths = tempRoot();
    const blocker = join(paths.root, 'blocker');
    writeFileSync(blocker, 'x');
    await expect(
      new PolicyChallengeStore(join(blocker, 'challenges'), paths.attestations).initialize(),
    ).rejects.toThrow(/ENOTDIR/);
  });
});

describe('challenge documents', () => {
  it('writes and reads a canonical 0600 challenge', async () => {
    const instance = await store();
    const value = challenge();
    await instance.writeChallenge(value);
    const paths = tempRoot();
    const explicitRoot = join(paths.root, 'documents');
    const explicit = new PolicyChallengeStore(
      join(explicitRoot, 'challenges'),
      join(explicitRoot, 'attestations'),
    );
    await explicit.initialize();
    await explicit.writeChallenge(value);
    const path = join(explicitRoot, 'challenges', `${CHALLENGE_ID}.json`);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readFileSync(path, 'utf8')).not.toContain('\n');
    expect(await instance.readChallenge(CHALLENGE_ID)).toEqual(value);
  });

  it('refuses an existing document and leaves no temp file', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    await instance.writeChallenge(challenge());
    await expect(instance.writeChallenge(challenge())).rejects.toThrow(/EEXIST/);
    expect(tempFiles(dir)).toEqual([]);
  });

  it('validates before writing and rejects invalid documents', async () => {
    const instance = await store();
    await expect(
      instance.writeChallenge({ ...challenge(), nonce: 'bad' }),
    ).rejects.toThrow(/nonce/);
  });

  it('rejects path traversal and unsafe identifiers', async () => {
    const instance = await store();
    await expectStoreCode(() => instance.readChallenge('../escape'), 'INVALID_PATH');
    await expectStoreCode(() => instance.readChallenge('a..b'), 'INVALID_PATH');
    await expectStoreCode(() => instance.readChallenge('-leading'), 'INVALID_PATH');
    await expectStoreCode(
      () => instance.readChallenge('x'.repeat(200)),
      'INVALID_PATH',
    );
  });

  it('reports missing, symlinked, non-file, oversized and malformed documents', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'), {
      maxFileBytes: 100,
    });
    await instance.initialize();
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'NOT_FOUND');

    const target = join(dir, `${CHALLENGE_ID_TWO}.json`);
    writeFileSync(target, '{}');
    const link = join(dir, `${CHALLENGE_ID}.json`);
    symlinkSync(target, link);
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'SYMLINK');

    rmSync(link);
    mkdirSync(join(dir, `${CHALLENGE_ID}.json`), { recursive: true });
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'INVALID_DOCUMENT');

    rmSync(join(dir, `${CHALLENGE_ID}.json`), { recursive: true });
    writeFileSync(join(dir, `${CHALLENGE_ID}.json`), 'x'.repeat(200));
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'TOO_LARGE');

    writeFileSync(join(dir, `${CHALLENGE_ID}.json`), '{}');
    await expect(instance.readChallenge(CHALLENGE_ID)).rejects.toThrow(/missing/);
  });

  it.skipIf(process.platform !== 'linux')('rejects a FIFO document without blocking', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    execFileSync('mkfifo', [join(dir, `${CHALLENGE_ID}.json`)]);
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'INVALID_DOCUMENT');
  });

  it('lists valid challenges in issue order and skips malformed or unsafe entries', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    const later = createPolicyChallenge(
      { consumerInstanceId: INSTANCE_TWO, replicaId: 'replica-2', expected: binding },
      { now: new Date(NOW.getTime() + 1_000), nonce: () => Buffer.alloc(32, 8), id: () => CHALLENGE_ID_TWO },
    );
    await instance.writeChallenge(challenge());
    await instance.writeChallenge(later);
    const sameTime = createPolicyChallenge(
      { consumerInstanceId: INSTANCE_TWO, replicaId: 'replica-3', expected: binding },
      { now: NOW, nonce: () => Buffer.alloc(32, 9), id: () => CHALLENGE_ID_THREE },
    );
    await instance.writeChallenge(sameTime);
    writeFileSync(join(dir, `${ATTESTATION_ID}.json`), 'not json');
    writeFileSync(join(dir, 'a..b.json'), '{}');
    writeFileSync(join(dir, 'README.txt'), 'ignored');
    mkdirSync(join(dir, `${ATTESTATION_ID}.json.d`), { recursive: true });
    mkdirSync(join(dir, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.json'), {
      recursive: true,
    });
    const listed = await instance.listChallenges();
    expect(listed.map((item) => item.challengeId)).toEqual([
      CHALLENGE_ID_THREE,
      CHALLENGE_ID,
      CHALLENGE_ID_TWO,
    ]);
  });

  it('skips hostile symlinks, oversized documents and non-regular entries', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    await instance.writeChallenge(challenge());

    const target = join(paths.root, 'target.json');
    writeFileSync(target, '{}');
    symlinkSync(target, join(dir, `${CHALLENGE_ID_TWO}.json`));
    writeFileSync(join(dir, `${CHALLENGE_ID_THREE}.json`), 'x'.repeat(9_000));
    mkdirSync(join(dir, `${ATTESTATION_ID}.json`));
    writeFileSync(join(dir, 'a..b.json'), '{}');

    const listed = await instance.listChallenges();
    expect(listed.map((item) => item.challengeId)).toEqual([CHALLENGE_ID]);
  });

  it.skipIf(process.getuid?.() === 0)('skips an unreadable entry instead of aborting the listing', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    const unreadable = join(dir, `${CHALLENGE_ID}.json`);
    writeFileSync(unreadable, '{}', { mode: 0o000 });
    chmodSync(unreadable, 0o000);
    // A permission error is mapped to a bounded UNREADABLE store error and
    // skipped per entry; an empty listing is the safe result.
    await expect(instance.listChallenges()).resolves.toEqual([]);
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'UNREADABLE');
  });

  it('skips a misnamed copy and deduplicates challenge identifiers', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    await instance.writeChallenge(challenge());
    copyFileSync(
      join(dir, `${CHALLENGE_ID}.json`),
      join(dir, `${CHALLENGE_ID_TWO}.json`),
    );
    const listed = await instance.listChallenges();
    expect(listed.map((item) => item.challengeId)).toEqual([CHALLENGE_ID]);
    // The misnamed copy is not removed by the canonical identifier path; the
    // cleanup/orphan path owns it instead.
    expect(readdirSync(dir)).toHaveLength(2);
  });

  it('enforces the directory file bound', async () => {
    const instance = await store({ maxFiles: 1 });
    await instance.writeChallenge(challenge());
    await expectStoreCode(
      () => instance.writeChallenge(challenge(CHALLENGE_ID_TWO, INSTANCE_TWO)),
      'BOUND_EXCEEDED',
    );
  });

  it('enforces a per-instance rate limit', async () => {
    const limiter = new ChallengeRateLimiter(1, 1_000);
    const instance = await store({ rateLimiter: limiter, now: () => 1_000 });
    await instance.writeChallenge(challenge());
    await expectStoreCode(
      () => instance.writeChallenge(challenge(CHALLENGE_ID_TWO)),
      'RATE_LIMITED',
    );
    await expect(
      instance.writeChallenge(challenge(CHALLENGE_ID_TWO, INSTANCE_TWO)),
    ).resolves.toBeUndefined();
  });

  it('uses the wall clock for rate limiting when no clock is supplied', async () => {
    const instance = await store({
      rateLimiter: new ChallengeRateLimiter(1, 60_000),
    });
    await instance.writeChallenge(challenge());
    await expectStoreCode(
      () => instance.writeChallenge(challenge(CHALLENGE_ID_TWO)),
      'RATE_LIMITED',
    );
  });

  it('removes existing challenges and ignores a missing one', async () => {
    const instance = await store();
    await instance.writeChallenge(challenge());
    await instance.removeChallenge(CHALLENGE_ID);
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'NOT_FOUND');
    await expect(instance.removeChallenge(CHALLENGE_ID)).resolves.toBeUndefined();
  });

  it('refuses to remove a symlink target', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    const target = join(paths.root, 'target.json');
    writeFileSync(target, '{}');
    symlinkSync(target, join(dir, `${CHALLENGE_ID}.json`));
    await expectStoreCode(
      () => instance.removeChallenge(CHALLENGE_ID),
      'SYMLINK',
    );
  });

  it('surfaces non-ENOENT errors when the store path is replaced by a file', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'challenges');
    const instance = new PolicyChallengeStore(dir, join(paths.root, 'attestations'));
    await instance.initialize();
    rmSync(dir, { recursive: true, force: true });
    writeFileSync(dir, 'blocker');
    await expectStoreCode(() => instance.readChallenge(CHALLENGE_ID), 'UNREADABLE');
    await expect(instance.removeChallenge(CHALLENGE_ID)).rejects.toThrow(/ENOTDIR/);
  });
});

describe('attestation documents', () => {
  it('writes, replaces and reads a 0600 attestation canonical document', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(join(paths.root, 'challenges'), dir);
    await instance.initialize();
    const value = attestation();
    await instance.writeAttestation(value);
    await instance.writeAttestation(value);
    expect(statSync(join(dir, `${ATTESTATION_ID}.json`)).mode & 0o777).toBe(0o600);
    expect(await instance.readAttestation(ATTESTATION_ID)).toEqual(value);
  });

  it('honours a 0644 attestation mode', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(join(paths.root, 'challenges'), dir, {
      attestationMode: 0o644,
    });
    await instance.initialize();
    await instance.writeAttestation(attestation());
    expect(statSync(join(dir, `${ATTESTATION_ID}.json`)).mode & 0o777).toBe(0o644);
  });

  it('validates before writing and enforces the file bound', async () => {
    const instance = await store({ maxFiles: 1, now: () => NOW.getTime() });
    await expect(
      instance.writeAttestation({ ...attestation(), sequence: 0 }),
    ).rejects.toThrow(/sequence/);
    await instance.writeAttestation(attestation());
    await expectStoreCode(
      () =>
        instance.writeAttestation(
          attestation(2, '44444444-4444-4444-8444-444444444444'),
        ),
      'BOUND_EXCEEDED',
    );
  });

  it('reclaims expired attestations before retrying a full directory', async () => {
    const instance = await store({ maxFiles: 2, now: () => NOW.getTime() });
    const old = new Date('2020-01-01T00:00:00.000Z');
    await instance.writeAttestation(
      attestation(1, ATTESTATION_ID, challenge(CHALLENGE_ID, INSTANCE, old), old),
    );
    await instance.writeAttestation(
      attestation(2, '44444444-4444-4444-8444-444444444444'),
    );
    // The third write hits the bound, reclaims the expired first document and
    // retries once, so sustained operation does not wedge on a full directory.
    await instance.writeAttestation(
      attestation(3, '55555555-5555-4555-8555-555555555555'),
    );
    expect((await instance.listAttestations()).map((item) => item.sequence)).toEqual([
      2, 3,
    ]);
  });

  it('fails with a bounded error when no expired attestation is reclaimable', async () => {
    const instance = await store({ maxFiles: 1, now: () => NOW.getTime() });
    await instance.writeAttestation(attestation(1));
    await expectStoreCode(
      () =>
        instance.writeAttestation(
          attestation(2, '44444444-4444-4444-8444-444444444444'),
        ),
      'BOUND_EXCEEDED',
    );
  });

  it('surfaces a non-capacity error instead of retrying cleanup', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
      { now: () => NOW.getTime() },
    );
    await instance.initialize();
    rmSync(paths.attestations, { recursive: true, force: true });
    writeFileSync(paths.attestations, 'blocker');
    await expect(instance.writeAttestation(attestation(1))).rejects.toThrow(/ENOTDIR/);
  });

  it('reports missing, symlinked, non-file, oversized and malformed attestations', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(join(paths.root, 'challenges'), dir, {
      maxFileBytes: 100,
    });
    await instance.initialize();
    await expectStoreCode(() => instance.readAttestation(ATTESTATION_ID), 'NOT_FOUND');
    const target = join(paths.root, 'target.json');
    writeFileSync(target, '{}');
    symlinkSync(target, join(dir, `${ATTESTATION_ID}.json`));
    await expectStoreCode(() => instance.readAttestation(ATTESTATION_ID), 'SYMLINK');
    rmSync(join(dir, `${ATTESTATION_ID}.json`));
    mkdirSync(join(dir, `${ATTESTATION_ID}.json`), { recursive: true });
    await expectStoreCode(
      () => instance.readAttestation(ATTESTATION_ID),
      'INVALID_DOCUMENT',
    );
    rmSync(join(dir, `${ATTESTATION_ID}.json`), { recursive: true });
    writeFileSync(join(dir, `${ATTESTATION_ID}.json`), 'x'.repeat(200));
    await expectStoreCode(() => instance.readAttestation(ATTESTATION_ID), 'TOO_LARGE');
    writeFileSync(join(dir, `${ATTESTATION_ID}.json`), '{}');
    await expect(instance.readAttestation(ATTESTATION_ID)).rejects.toThrow(/missing/);
  });

  it('lists attestations by sequence and skips malformed entries', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(join(paths.root, 'challenges'), dir);
    await instance.initialize();
    await instance.writeAttestation(
      attestation(2, '44444444-4444-4444-8444-444444444444'),
    );
    await instance.writeAttestation(attestation(1));
    writeFileSync(join(dir, '55555555-5555-4555-8555-555555555555.json'), 'nope');
    writeFileSync(join(dir, 'a..b.json'), '{}');
    mkdirSync(join(dir, '66666666-6666-4666-8666-666666666666.json'), {
      recursive: true,
    });
    const listed = await instance.listAttestations();
    expect(listed.map((item) => item.sequence)).toEqual([1, 2]);
  });

  it('skips hostile symlinks, oversized documents and non-regular entries', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(join(paths.root, 'challenges'), dir);
    await instance.initialize();
    await instance.writeAttestation(attestation());

    const target = join(paths.root, 'target.json');
    writeFileSync(target, '{}');
    symlinkSync(target, join(dir, '44444444-4444-4444-8444-444444444444.json'));
    writeFileSync(join(dir, '55555555-5555-4555-8555-555555555555.json'), 'x'.repeat(9_000));
    mkdirSync(join(dir, '66666666-6666-4666-8666-666666666666.json'), {
      recursive: true,
    });
    writeFileSync(join(dir, 'a..b.json'), '{}');

    const listed = await instance.listAttestations();
    expect(listed.map((item) => item.sequence)).toEqual([1]);
  });
});

describe('atomic writes', () => {
  it('installs a new file exclusively with an explicit mode', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'docs');
    mkdirSync(dir, { mode: 0o700 });
    const target = join(dir, 'document.json');
    await writeFileAtomically(target, '{"a":1}', { mode: 0o600, replace: false });
    expect(statSync(target).mode & 0o777).toBe(0o600);
    expect(readFileSync(target, 'utf8')).toBe('{"a":1}');
    expect(tempFiles(dir)).toEqual([]);
  });

  it('applies the exact mode on the open handle despite a restrictive umask', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'docs');
    mkdirSync(dir, { mode: 0o700 });
    const target = join(dir, 'document.json');
    const previousUmask = process.umask(0o777);
    try {
      await writeFileAtomically(target, '{"a":1}', { mode: 0o600 });
    } finally {
      process.umask(previousUmask);
    }
    expect(statSync(target).mode & 0o777).toBe(0o600);
  });

  it('replaces an existing file atomically', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'docs');
    mkdirSync(dir);
    const target = join(dir, 'document.json');
    writeFileSync(target, 'old');
    await writeFileAtomically(target, 'new');
    expect(readFileSync(target, 'utf8')).toBe('new');
    expect(tempFiles(dir)).toEqual([]);
  });

  it('cleans up after an exclusive-create collision', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'docs');
    mkdirSync(dir);
    const target = join(dir, 'document.json');
    writeFileSync(target, 'existing');
    await expect(
      writeFileAtomically(target, 'new', { replace: false }),
    ).rejects.toThrow(/EEXIST/);
    expect(readFileSync(target, 'utf8')).toBe('existing');
    expect(tempFiles(dir)).toEqual([]);
  });

  it('rejects symlink targets, directory targets and a missing parent', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'docs');
    mkdirSync(dir);
    const real = join(dir, 'real.json');
    writeFileSync(real, 'real');
    const link = join(dir, 'link.json');
    symlinkSync(real, link);
    await expectStoreCode(
      () => writeFileAtomically(link, 'new'),
      'SYMLINK',
    );
    mkdirSync(join(dir, 'dir.json'));
    await expectStoreCode(
      () => writeFileAtomically(join(dir, 'dir.json'), 'new'),
      'WRITE_FAILED',
    );
    await expect(
      writeFileAtomically(join(paths.root, 'missing', 'doc.json'), 'new'),
    ).rejects.toThrow(/ENOENT/);
  });

  it('rejects a symlinked parent directory instead of canonicalizing it', async () => {
    const paths = tempRoot();
    const real = join(paths.root, 'real');
    mkdirSync(real);
    const link = join(paths.root, 'link');
    symlinkSync(real, link);
    await expectStoreCode(
      () => writeFileAtomically(join(link, 'document.json'), 'data'),
      'SYMLINK',
    );
    expect(readdirSync(real)).toEqual([]);
  });

  it('surfaces a non-ENOENT target stat error', async () => {
    const paths = tempRoot();
    const dir = join(paths.root, 'docs');
    mkdirSync(dir);
    const target = join(dir, 'document.json');
    mkdirSync(target);
    await expectStoreCode(() => writeFileAtomically(target, 'x'), 'WRITE_FAILED');
  });});

describe('rate limiter and options', () => {
  it('allows, rejects, windows and resets per instance', () => {
    const limiter = new ChallengeRateLimiter(2, 1_000);
    expect(limiter.allow('one', 1_000)).toBe(true);
    expect(limiter.allow('one', 1_100)).toBe(true);
    expect(limiter.allow('one', 1_200)).toBe(false);
    expect(limiter.allow('two', 1_200)).toBe(true);
    expect(limiter.allow('one', 2_001)).toBe(true);
    limiter.reset('one');
    expect(limiter.allow('one', 2_002)).toBe(true);
    limiter.reset();
    expect(limiter.allow('one', 2_003)).toBe(true);
  });

  it('rejects invalid limiter and store options', () => {
    expect(() => new ChallengeRateLimiter(0, 1)).toThrow(/positive safe integers/);
    expect(() => new ChallengeRateLimiter(1, 0)).toThrow(/positive safe integers/);
    expect(() => new ChallengeRateLimiter(1.5, 1)).toThrow(/positive safe integers/);
    expect(() => new ChallengeRateLimiter(1, 1, 0)).toThrow(/positive safe integers/);
    const paths = tempRoot();
    expect(
      () => new PolicyChallengeStore(paths.challenges, paths.attestations, { maxFileBytes: 0 }),
    ).toThrow(/maxFileBytes/);
    expect(
      () => new PolicyChallengeStore(paths.challenges, paths.attestations, { maxFiles: 0 }),
    ).toThrow(/maxFiles/);
    expect(
      () =>
        new PolicyChallengeStore(paths.challenges, paths.attestations, {
          attestationMode: 0o604 as 0o600,
        }),
    ).toThrow(/0600, 0640 or 0644/);
    expect(
      () =>
        new PolicyChallengeStore(paths.challenges, paths.attestations, {
          orphanMaxAgeMs: 0,
        }),
    ).toThrow(/orphanMaxAgeMs/);
    expect(
      () =>
        new PolicyChallengeStore(paths.challenges, paths.attestations, {
          maxDocumentRetentionMs: 0,
        }),
    ).toThrow(/maxDocumentRetentionMs/);
    expect(
      () =>
        new PolicyChallengeStore(paths.challenges, paths.attestations, {
          maxCleanupEntries: 0,
        }),
    ).toThrow(/maxCleanupEntries/);
    expect(
      () =>
        new PolicyChallengeStore(paths.challenges, paths.attestations, {
          expectedUid: -1,
        }),
    ).toThrow(/ExpectedUid/i);
  });

  it('bounds retained instance windows and evicts expired entries', () => {
    const limiter = new ChallengeRateLimiter(1, 1_000, 2);
    expect(limiter.allow('a', 1_000)).toBe(true);
    expect(limiter.allow('b', 1_000)).toBe(true);
    expect(limiter.size).toBe(2);
    expect(limiter.allow('c', 1_000)).toBe(true);
    expect(limiter.size).toBe(2);

    // A rotating instance identifier cannot grow the map without bound.
    for (let index = 0; index < 100; index += 1) {
      expect(limiter.allow(`rotating-${index}`, 1_000 + index)).toBe(true);
      expect(limiter.size).toBeLessThanOrEqual(2);
    }

    // Expired windows are evicted before the cap is considered.
    expect(limiter.allow('after-window', 10_000)).toBe(true);
    expect(limiter.size).toBe(1);
  });

  it('rate-limits the ninth default challenge within the 30-second window', async () => {
    const instance = await store({ now: () => 1_000 });
    for (let index = 0; index < 8; index += 1) {
      const suffix = index.toString(16).padStart(12, '0');
      await instance.writeChallenge(
        challenge(`22222222-2222-4222-8222-${suffix}`, INSTANCE),
      );
    }
    await expectStoreCode(
      () =>
        instance.writeChallenge(
          challenge('22222222-2222-4222-8222-000000000008', INSTANCE),
        ),
      'RATE_LIMITED',
    );
  });

  it('admits only one concurrent write at a shared capacity bound', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
      { maxFiles: 1, now: () => NOW.getTime() },
    );
    await instance.initialize();
    const results = await Promise.allSettled([
      instance.writeChallenge(challenge(CHALLENGE_ID, INSTANCE)),
      instance.writeChallenge(challenge(CHALLENGE_ID_TWO, INSTANCE_TWO)),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(rejected?.reason).toBeInstanceOf(PolicyChallengeStoreError);
    expect((rejected?.reason as PolicyChallengeStoreError).code).toBe(
      'BOUND_EXCEEDED',
    );
    expect(readdirSync(paths.challenges)).toHaveLength(1);
  });
});

describe('expired-document cleanup', () => {
  it('removes expired documents and stale hostile entries without following symlinks', async () => {
    const paths = tempRoot();
    const challengeDir = join(paths.root, 'challenges');
    const attestationDir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(challengeDir, attestationDir, {
      orphanMaxAgeMs: 1_000,
    });
    await instance.initialize();
    const old = new Date('2020-01-01T00:00:00.000Z');
    await instance.writeChallenge(challenge(CHALLENGE_ID, INSTANCE, old));
    await instance.writeChallenge(challenge(CHALLENGE_ID_TWO, INSTANCE_TWO, NOW));
    await instance.writeAttestation(
      attestation(
        1,
        ATTESTATION_ID,
        challenge(CHALLENGE_ID, INSTANCE, old),
        old,
      ),
    );

    const oldEpoch = new Date('2020-01-01T00:00:00.000Z');
    const recent = new Date(NOW.getTime() + 10_000);
    for (const [name, body, mtime] of [
      ['77777777-7777-4777-8777-777777777777.json', '{"expiresAt":"nope"}', oldEpoch],
      ['88888888-8888-4888-8888-888888888888.json', 'not json', recent],
      ['.tmp-orphan', 'temp', oldEpoch],
      ['.tmp-recent', 'temp', recent],
    ] as const) {
      const path = join(challengeDir, name);
      writeFileSync(path, body);
      utimesSync(path, mtime, mtime);
    }
    mkdirSync(join(challengeDir, 'subdirectory'), { recursive: true });
    const target = join(paths.root, 'target');
    writeFileSync(target, '{}');
    const staleLink = join(challengeDir, '99999999-9999-4999-8999-999999999999.json');
    symlinkSync(target, staleLink);
    lutimesSync(staleLink, oldEpoch, oldEpoch);
    const recentLink = join(challengeDir, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.json');
    symlinkSync(target, recentLink);
    lutimesSync(recentLink, recent, recent);

    const removed = await instance.cleanupExpired(new Date(NOW));
    expect(removed).toBe(5);
    expect(readdirSync(challengeDir).sort()).toEqual(
      [
        '.tmp-recent',
        '22222222-2222-4222-8222-222222222223.json',
        '88888888-8888-4888-8888-888888888888.json',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.json',
        'subdirectory',
      ].sort(),
    );
    expect(readdirSync(attestationDir)).toEqual([]);
  });

  it('preserves unexpired documents until their signed expiry', async () => {
    const paths = tempRoot();
    const challengeDir = join(paths.root, 'challenges');
    const attestationDir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(challengeDir, attestationDir, {
      orphanMaxAgeMs: 1_000,
    });
    await instance.initialize();
    await instance.writeChallenge(challenge(CHALLENGE_ID, INSTANCE, NOW));
    await instance.writeAttestation(attestation(1, ATTESTATION_ID, challenge(), NOW));
    const oldEpoch = new Date('2020-01-01T00:00:00.000Z');
    utimesSync(join(challengeDir, `${CHALLENGE_ID}.json`), oldEpoch, oldEpoch);
    utimesSync(join(attestationDir, `${ATTESTATION_ID}.json`), oldEpoch, oldEpoch);

    expect(await instance.cleanupExpired(new Date(NOW))).toBe(0);
    expect(await instance.listChallenges()).toHaveLength(1);
    expect(await instance.listAttestations()).toHaveLength(1);
  });

  it('caps the number of entries processed per pass', async () => {
    const paths = tempRoot();
    const challengeDir = join(paths.root, 'challenges');
    const attestationDir = join(paths.root, 'attestations');
    const instance = new PolicyChallengeStore(challengeDir, attestationDir, {
      maxCleanupEntries: 1,
    });
    await instance.initialize();
    const old = new Date('2020-01-01T00:00:00.000Z');
    await instance.writeChallenge(challenge(CHALLENGE_ID, INSTANCE, old));
    await instance.writeChallenge(challenge(CHALLENGE_ID_TWO, INSTANCE_TWO, old));
    await instance.writeAttestation(
      attestation(1, ATTESTATION_ID, challenge(CHALLENGE_ID, INSTANCE, old), old),
    );

    expect(await instance.cleanupExpired(new Date(NOW))).toBe(1);
    // The per-pass cap processed one entry and stopped the inner loop.
    expect(readdirSync(challengeDir)).toHaveLength(1);
    // The outer loop stopped before the second directory.
    expect(readdirSync(attestationDir)).toHaveLength(1);
  });

  it('reclaims aged directories so a full challenge directory can recover', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
      { orphanMaxAgeMs: 1_000, maxFiles: 32 },
    );
    await instance.initialize();
    const old = new Date('2020-01-01T00:00:00.000Z');
    for (let index = 0; index < 64; index += 1) {
      const path = join(paths.challenges, `dir-${index}`);
      mkdirSync(path);
      utimesSync(path, old, old);
    }
    expect(await instance.cleanupExpired(new Date(NOW))).toBe(64);
    expect(readdirSync(paths.challenges)).toEqual([]);
    await expect(instance.writeChallenge(challenge())).resolves.toBeUndefined();
  });

  it('removes an aged socket or FIFO-style non-file entry', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
      { orphanMaxAgeMs: 1_000 },
    );
    await instance.initialize();
    const socketPath = join(paths.challenges, 'hostile.sock');
    const server = createServer();
    await new Promise<void>((resolve) => {
      server.listen(socketPath, resolve);
    });
    try {
      const old = new Date('2020-01-01T00:00:00.000Z');
      utimesSync(socketPath, old, old);
      mkdirSync(join(paths.challenges, 'fresh-dir'));
      execFileSync('mkfifo', [join(paths.challenges, 'fresh.fifo')]);
      expect(await instance.cleanupExpired(new Date(NOW))).toBe(1);
      expect(readdirSync(paths.challenges).sort()).toEqual([
        'fresh-dir',
        'fresh.fifo',
      ]);
    } finally {
      server.close();
    }
  });

  it('tolerates a non-empty aged directory instead of deleting its contents', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
      { orphanMaxAgeMs: 1_000 },
    );
    await instance.initialize();
    const directory = join(paths.challenges, 'busy');
    mkdirSync(directory);
    writeFileSync(join(directory, 'inside'), 'x');
    const old = new Date('2020-01-01T00:00:00.000Z');
    utimesSync(directory, old, old);
    expect(await instance.cleanupExpired(new Date(NOW))).toBe(0);
    expect(readdirSync(directory)).toEqual(['inside']);
  });

  it('reclaims a 23-hour-future document after the 5-minute retention bound', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
      { orphanMaxAgeMs: 1_000 },
    );
    await instance.initialize();
    const twentyThreeHoursAhead = new Date(
      NOW.getTime() + 23 * 60 * 60 * 1_000,
    ).toISOString();
    const farFuture = {
      ...attestation(),
      expiresAt: twentyThreeHoursAhead,
    };
    writeFileSync(
      join(paths.attestations, `${ATTESTATION_ID}.json`),
      JSON.stringify(farFuture),
      { mode: 0o600 },
    );
    writeFileSync(
      join(paths.challenges, `${CHALLENGE_ID}.json`),
      JSON.stringify({ expiresAt: '9999-12-31T23:59:59.000Z' }),
      { mode: 0o600 },
    );
    const old = new Date('2020-01-01T00:00:00.000Z');
    utimesSync(join(paths.attestations, `${ATTESTATION_ID}.json`), old, old);
    utimesSync(join(paths.challenges, `${CHALLENGE_ID}.json`), old, old);
    // Fresh far-future/invalid documents are retained until the orphan age.
    writeFileSync(
      join(paths.challenges, `${CHALLENGE_ID_TWO}.json`),
      JSON.stringify({ expiresAt: '9999-12-31T23:59:59.000Z' }),
      { mode: 0o600 },
    );
    const freshAttestationId = '44444444-4444-4444-8444-444444444444';
    writeFileSync(
      join(paths.attestations, `${freshAttestationId}.json`),
      JSON.stringify({
        ...attestation(2, freshAttestationId),
        expiresAt: '9999-12-31T23:59:59.000Z',
      }),
      { mode: 0o600 },
    );
    expect(await instance.cleanupExpired(new Date(NOW))).toBe(2);
    expect(readdirSync(paths.challenges)).toEqual([`${CHALLENGE_ID_TWO}.json`]);
    expect(readdirSync(paths.attestations)).toEqual([`${freshAttestationId}.json`]);
  });

  it('retries capacity after cleanup for a full attestation directory', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
      { maxFiles: 2, orphanMaxAgeMs: 1_000, now: () => NOW.getTime() },
    );
    await instance.initialize();
    const old = new Date('2020-01-01T00:00:00.000Z');
    for (const name of ['full-1', 'full-2']) {
      const path = join(paths.attestations, name);
      mkdirSync(path);
      utimesSync(path, old, old);
    }
    await instance.writeAttestation(attestation());
    expect(await instance.listAttestations()).toHaveLength(1);
  });

  it('uses the current wall clock by default', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      join(paths.root, 'challenges'),
      join(paths.root, 'attestations'),
    );
    await instance.initialize();
    await instance.writeChallenge(
      challenge(CHALLENGE_ID, INSTANCE, new Date('2020-01-01T00:00:00.000Z')),
    );
    expect(await instance.cleanupExpired()).toBe(1);
  });
});

describe('phase 2 access modes', () => {
  it('supports distinct-uid directories and group-readable documents', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      paths.challenges,
      paths.attestations,
      {
        challengeDirectoryMode: 0o2770,
        attestationDirectoryMode: 0o2750,
        challengeDocumentMode: 0o640,
        attestationDocumentMode: 0o640,
      },
    );
    await instance.initialize();
    expect(statSync(paths.challenges).mode & 0o7777).toBe(0o2770);
    expect(statSync(paths.attestations).mode & 0o7777).toBe(0o2750);
    await instance.writeChallenge(challenge());
    await instance.writeAttestation(attestation());
    expect(
      statSync(join(paths.challenges, `${CHALLENGE_ID}.json`)).mode & 0o777,
    ).toBe(0o640);
    expect(
      statSync(join(paths.attestations, `${ATTESTATION_ID}.json`)).mode & 0o777,
    ).toBe(0o640);
    expect((await instance.readChallenge(CHALLENGE_ID)).challengeId).toBe(
      CHALLENGE_ID,
    );
  });

  it('still accepts the legacy attestation alias and a 0644 attestation', async () => {
    const paths = tempRoot();
    const instance = new PolicyChallengeStore(
      paths.challenges,
      paths.attestations,
      { attestationMode: 0o644 },
    );
    await instance.initialize();
    await instance.writeAttestation(attestation());
    expect(
      statSync(join(paths.attestations, `${ATTESTATION_ID}.json`)).mode & 0o777,
    ).toBe(0o644);
  });

  it('fails closed on a wrong challenge or attestation owner', async () => {
    const challengeOwned = tempRoot();
    await expectStoreCode(
      () =>
        new PolicyChallengeStore(
          challengeOwned.challenges,
          challengeOwned.attestations,
          { challengeExpectedUid: 123_456_789 },
        ).initialize(),
      'INSECURE_DIRECTORY',
    );

    const attestationOwned = tempRoot();
    await expectStoreCode(
      () =>
        new PolicyChallengeStore(
          attestationOwned.challenges,
          attestationOwned.attestations,
          { attestationExpectedUid: 123_456_789 },
        ).initialize(),
      'INSECURE_DIRECTORY',
    );
  });

  it('fails closed when the directory mode is not the exact configured mode', async () => {
    const sameUid = tempRoot();
    mkdirSync(sameUid.challenges, { mode: 0o700 });
    chmodSync(sameUid.challenges, 0o700);
    await expectStoreCode(
      () =>
        new PolicyChallengeStore(sameUid.challenges, sameUid.attestations, {
          challengeDirectoryMode: 0o2770,
        }).initialize(),
      'INSECURE_DIRECTORY',
    );

    const shared = tempRoot();
    mkdirSync(shared.attestations, { mode: 0o2750 });
    chmodSync(shared.attestations, 0o2750);
    await expectStoreCode(
      () =>
        new PolicyChallengeStore(
          shared.challenges,
          shared.attestations,
        ).initialize(),
      'INSECURE_DIRECTORY',
    );

    const worldWritable = tempRoot();
    mkdirSync(worldWritable.challenges, { mode: 0o777 });
    chmodSync(worldWritable.challenges, 0o777);
    await expectStoreCode(
      () =>
        new PolicyChallengeStore(
          worldWritable.challenges,
          worldWritable.attestations,
        ).initialize(),
      'INSECURE_DIRECTORY',
    );
  });

  it('rejects unsupported mode and owner values', () => {
    const paths = tempRoot();
    const invalid = [
      { challengeDirectoryMode: 0o750 as 0o700 },
      { attestationDirectoryMode: 0o2770 as 0o700 },
      { challengeDocumentMode: 0o644 as 0o600 },
      { attestationDocumentMode: 0o666 as 0o600 },
      { challengeExpectedUid: -1 },
      { attestationExpectedUid: -1 },
    ];
    for (const overrides of invalid) {
      expect(
        () =>
          new PolicyChallengeStore(paths.challenges, paths.attestations, overrides),
      ).toThrow(PolicyChallengeStoreError);
    }
  });
});
