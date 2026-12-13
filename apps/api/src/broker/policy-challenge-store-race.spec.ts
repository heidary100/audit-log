import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Deterministic race simulation for the filesystem transport. The real
 * filesystem cannot be made to delete an entry between readdir and lstat, so
 * `node:fs/promises` is selectively wrapped to raise the same ENOENT/EACCES
 * errors and to emulate a file that grows after fstat.
 */
const race = vi.hoisted(() => ({
  lstat: 'ok' as 'ok' | 'enoent' | 'eacces',
  unlink: 'ok' as 'ok' | 'enoent' | 'eacces',
  grow: false,
  openError: 'ok' as 'ok' | 'eacces' | 'eperm',
  openErrorSuffix: '',
  statErrorSuffix: '',
  writeMode: 'ok' as 'ok' | 'partial' | 'zero',
  futureMtimeSuffix: '',
  futureMtimeValue: 0,
  futureCtimeValue: 0,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const errno = (code: string): NodeJS.ErrnoException => {
    const error = new Error(code) as NodeJS.ErrnoException;
    error.code = code;
    return error;
  };
  return {
    ...actual,
    lstat: async (...args: Parameters<typeof actual.lstat>) => {
      const [path] = args;
      if (
        race.futureMtimeSuffix !== '' &&
        typeof path === 'string' &&
        path.endsWith(race.futureMtimeSuffix)
      ) {
        return {
          isSymbolicLink: () => false,
          isDirectory: () => false,
          isFile: () => true,
          mtimeMs: race.futureMtimeValue,
          ctimeMs: race.futureCtimeValue,
        } as unknown as Awaited<ReturnType<typeof actual.lstat>>;
      }
      if (race.lstat === 'enoent') {
        throw errno('ENOENT');
      }
      if (race.lstat === 'eacces') {
        throw errno('EACCES');
      }
      return actual.lstat(...args);
    },
    unlink: async (...args: Parameters<typeof actual.unlink>) => {
      if (race.unlink === 'enoent') {
        throw errno('ENOENT');
      }
      if (race.unlink === 'eacces') {
        throw errno('EACCES');
      }
      return actual.unlink(...args);
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      const [path, flags, mode] = args;
      if (
        race.openError !== 'ok' &&
        typeof path === 'string' &&
        path.endsWith(race.openErrorSuffix)
      ) {
        throw errno(race.openError === 'eacces' ? 'EACCES' : 'EPERM');
      }
      if (
        race.statErrorSuffix !== '' &&
        typeof path === 'string' &&
        path.endsWith(race.statErrorSuffix)
      ) {
        return {
          stat: async () => {
            throw errno('EIO');
          },
          read: async (buffer: Buffer) => ({ bytesRead: 0, buffer }),
          close: async () => undefined,
        } as unknown as Awaited<ReturnType<typeof actual.open>>;
      }
      if (race.grow && typeof path === 'string' && path.endsWith('.json')) {
        const payload = Buffer.alloc(20_000, 0x78);
        let served = false;
        return {
          stat: async () => ({
            isFile: () => true,
            size: 0,
            mode: 0o100600,
            uid: 0,
          }),
          read: async (buffer: Buffer, offset: number, length: number) => {
            if (served) {
              return { bytesRead: 0, buffer };
            }
            served = true;
            const count = Math.min(length, payload.length);
            payload.copy(buffer, offset, 0, count);
            return { bytesRead: count, buffer };
          },
          close: async () => undefined,
        } as unknown as Awaited<ReturnType<typeof actual.open>>;
      }
      const real = await actual.open(path, flags, mode);
      if (
        race.writeMode !== 'ok' &&
        typeof path === 'string' &&
        path.includes('.tmp-')
      ) {
        let served = false;
        return {
          stat: real.stat.bind(real),
          read: real.read.bind(real),
          chmod: real.chmod.bind(real),
          sync: real.sync.bind(real),
          close: real.close.bind(real),
          write: async (
            buffer: Buffer,
            offset: number,
            length: number,
            position: number | null,
          ) => {
            if (!served && race.writeMode === 'zero') {
              served = true;
              return { bytesWritten: 0, buffer };
            }
            if (!served && race.writeMode === 'partial') {
              served = true;
              const count = Math.max(1, Math.floor(length / 2));
              return real.write(buffer, offset, count, position);
            }
            return real.write(buffer, offset, length, position);
          },
        } as unknown as Awaited<ReturnType<typeof actual.open>>;
      }
      return real;
    },
  };
});

import {
  PolicyChallengeStore,
  PolicyChallengeStoreError,
  writeFileAtomically,
} from './policy-challenge-store.js';
import {
  createPolicyChallenge,
  type PolicyBinding,
} from './policy-attestation.js';

const NOW = new Date('2026-12-13T00:00:00.000Z');
const INSTANCE = '11111111-1111-4111-8111-111111111111';
const CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';
const CHALLENGE_ID_TWO = '22222222-2222-4222-8222-222222222223';

const binding: PolicyBinding = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
  policyFingerprint: 'a'.repeat(64),
};

const directories: string[] = [];

function tempRoot(): { root: string; challenges: string; attestations: string } {
  const root = mkdtempSync(join(tmpdir(), 'policy-store-race-'));
  directories.push(root);
  return {
    root,
    challenges: join(root, 'challenges'),
    attestations: join(root, 'attestations'),
  };
}

function challenge(now = NOW) {
  return createPolicyChallenge(
    { consumerInstanceId: INSTANCE, replicaId: 'replica-1', expected: binding },
    { now, nonce: () => Buffer.alloc(32, 7), id: () => CHALLENGE_ID },
  );
}

async function store(options: ConstructorParameters<typeof PolicyChallengeStore>[2] = {}) {
  const paths = tempRoot();
  const instance = new PolicyChallengeStore(paths.challenges, paths.attestations, options);
  await instance.initialize();
  return { instance, paths };
}

async function expectCode(operation: () => Promise<unknown>, code: string) {
  await expect(operation()).rejects.toSatisfy(
    (error: unknown) =>
      error instanceof PolicyChallengeStoreError && error.code === code,
  );
}

beforeEach(() => {
  race.lstat = 'ok';
  race.unlink = 'ok';
  race.grow = false;
  race.openError = 'ok';
  race.openErrorSuffix = '';
  race.statErrorSuffix = '';
  race.writeMode = 'ok';
  race.futureMtimeSuffix = '';
  race.futureMtimeValue = 0;
  race.futureCtimeValue = 0;
});

afterEach(() => {
  race.lstat = 'ok';
  race.unlink = 'ok';
  race.grow = false;
  race.openError = 'ok';
  race.openErrorSuffix = '';
  race.statErrorSuffix = '';
  race.writeMode = 'ok';
  race.futureMtimeSuffix = '';
  race.futureMtimeValue = 0;
  race.futureCtimeValue = 0;
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('filesystem transport races', () => {
  it('rejects a document that grows past the bound after fstat', async () => {
    const { instance } = await store({ maxFileBytes: 8_192 });
    race.grow = true;
    await expectCode(() => instance.readChallenge(CHALLENGE_ID), 'TOO_LARGE');
  });

  it('tolerates an entry that disappears before lstat', async () => {
    const { instance, paths } = await store({ orphanMaxAgeMs: 1_000 });
    const target = join(paths.root, 'target');
    writeFileSync(target, '{}');
    symlinkSync(target, join(paths.challenges, `${CHALLENGE_ID}.json`));
    race.lstat = 'enoent';
    expect(await instance.cleanupExpired(new Date(NOW))).toBe(0);
  });

  it('surfaces a non-ENOENT lstat error', async () => {
    const { instance, paths } = await store();
    const target = join(paths.root, 'target');
    writeFileSync(target, '{}');
    symlinkSync(target, join(paths.challenges, `${CHALLENGE_ID}.json`));
    race.lstat = 'eacces';
    await expect(instance.cleanupExpired(new Date(NOW))).rejects.toThrow(/EACCES/);
  });

  it('tolerates an entry that disappears before unlink', async () => {
    const { instance, paths } = await store();
    await instance.writeChallenge(challenge(new Date('2020-01-01T00:00:00.000Z')));
    const path = join(paths.challenges, `${CHALLENGE_ID}.json`);
    utimesSync(path, new Date('2020-01-01T00:00:00.000Z'), new Date('2020-01-01T00:00:00.000Z'));
    race.unlink = 'enoent';
    expect(await instance.cleanupExpired(new Date(NOW))).toBe(0);
  });

  it('surfaces a non-ENOENT unlink error', async () => {
    const { instance } = await store();
    await instance.writeChallenge(challenge(new Date('2020-01-01T00:00:00.000Z')));
    race.unlink = 'eacces';
    await expect(instance.cleanupExpired(new Date(NOW))).rejects.toThrow(/EACCES/);
  });

  it('skips EACCES and EPERM entries per listing and ages them during cleanup', async () => {
    const { instance, paths } = await store({ orphanMaxAgeMs: 1_000 });
    await instance.writeChallenge(challenge());
    const unreadable = join(paths.challenges, `${CHALLENGE_ID_TWO}.json`);
    race.openErrorSuffix = `${CHALLENGE_ID_TWO}.json`;
    const old = new Date('2020-01-01T00:00:00.000Z');

    for (const code of ['eacces', 'eperm'] as const) {
      writeFileSync(unreadable, '{}', { mode: 0o600 });
      utimesSync(unreadable, old, old);
      race.openError = code;
      expect((await instance.listChallenges()).map((item) => item.challengeId)).toEqual([
        CHALLENGE_ID,
      ]);
      expect(await instance.cleanupExpired(new Date(NOW))).toBe(1);
    }
  });

  it('skips an entry whose stat fails with EIO', async () => {
    const { instance, paths } = await store();
    await instance.writeChallenge(challenge());
    writeFileSync(join(paths.challenges, `${CHALLENGE_ID_TWO}.json`), '{}', {
      mode: 0o600,
    });
    race.statErrorSuffix = `${CHALLENGE_ID_TWO}.json`;
    expect((await instance.listChallenges()).map((item) => item.challengeId)).toEqual([
      CHALLENGE_ID,
    ]);
  });

  it('ages an invalid document by ctime even when mtime is in the future', async () => {
    const { instance, paths } = await store({ orphanMaxAgeMs: 1_000 });
    const path = join(paths.challenges, `${CHALLENGE_ID_TWO}.json`);
    writeFileSync(path, '{}', { mode: 0o600 });
    race.futureMtimeSuffix = `${CHALLENGE_ID_TWO}.json`;
    race.futureMtimeValue = NOW.getTime() + 10_000_000;
    race.futureCtimeValue = new Date('2020-01-01T00:00:00.000Z').getTime();
    expect(await instance.cleanupExpired(new Date(NOW))).toBe(1);
  });

  it('loops over short writes and fails on a zero-length write', async () => {
    const { paths } = await store();
    const target = join(paths.challenges, 'atomic.json');
    race.writeMode = 'partial';
    await writeFileAtomically(target, 'payload', { mode: 0o600 });
    expect(readFileSync(target, 'utf8')).toBe('payload');

    race.writeMode = 'zero';
    await expect(
      writeFileAtomically(join(paths.challenges, 'short.json'), 'payload'),
    ).rejects.toThrow(/short write/);
  });
});
