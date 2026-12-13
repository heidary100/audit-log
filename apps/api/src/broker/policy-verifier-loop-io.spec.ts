import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const io = vi.hoisted(() => ({
  lockWrite: 'ok' as 'ok' | 'partial' | 'zero',
  lockOpenError: false,
  lockStatError: false,
  directorySyncError: false,
  renameError: false,
  sequenceGrow: false,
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
    open: async (...args: Parameters<typeof actual.open>) => {
      const [path, flags, mode] = args;
      if (io.directorySyncError && flags === 'r') {
        throw errno('EIO');
      }
      if (
        io.sequenceGrow &&
        typeof path === 'string' &&
        path.endsWith('grow.json')
      ) {
        let served = false;
        const payload = Buffer.alloc(2_000, 0x20);
        return {
          stat: async () => ({
            isFile: () => true,
            size: 0,
            mode: 0o100600,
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
      if (
        io.lockOpenError &&
        typeof flags === 'number' &&
        typeof path === 'string' &&
        path.endsWith('.lock')
      ) {
        throw errno('EACCES');
      }
      if (
        io.lockStatError &&
        typeof flags === 'number' &&
        typeof path === 'string' &&
        path.endsWith('.lock')
      ) {
        return {
          stat: async () => {
            throw errno('EIO');
          },
          read: async (buffer: Buffer) => ({ bytesRead: 0, buffer }),
          close: async () => undefined,
        } as unknown as Awaited<ReturnType<typeof actual.open>>;
      }
      const real = await actual.open(path, flags, mode);
      if (
        io.lockWrite !== 'ok' &&
        typeof path === 'string' &&
        path.endsWith('.lock')
      ) {
        let served = false;
        return {
          chmod: real.chmod.bind(real),
          sync: real.sync.bind(real),
          close: real.close.bind(real),
          write: async (
            buffer: Buffer,
            offset: number,
            length: number,
            position: number | null,
          ) => {
            if (!served && io.lockWrite === 'zero') {
              served = true;
              return { bytesWritten: 0, buffer };
            }
            if (!served && io.lockWrite === 'partial') {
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
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (io.renameError && String(args[0]).endsWith('.lock')) {
        throw errno('EACCES');
      }
      return actual.rename(...args);
    },
  };
});

import { PolicySequenceState, PolicyVerifierLock } from './policy-verifier-loop.js';

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'policy-verifier-io-'));
  directories.push(root);
  return root;
}

beforeEach(() => {
  io.lockWrite = 'ok';
  io.lockOpenError = false;
  io.lockStatError = false;
  io.directorySyncError = false;
  io.renameError = false;
  io.sequenceGrow = false;
});

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('bounded sequence and lock I/O', () => {
  it('rejects a sequence file that grows past the post-read bound', async () => {
    io.sequenceGrow = true;
    const state = new PolicySequenceState(join(tempRoot(), 'grow.json'));
    await expect(state.read()).rejects.toMatchObject({ code: 'SEQUENCE_CORRUPT' });
  });

  it('completes a lock write split across short writes', async () => {
    const path = join(tempRoot(), 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    io.lockWrite = 'partial';
    await lock.acquire();
    expect(lock.isHeld).toBe(true);
    const record = JSON.parse(readFileSync(path, 'utf8')) as { token: string };
    expect(typeof record.token).toBe('string');
    io.lockWrite = 'ok';
    await lock.release();
  });

  it('removes a partially-created lock after a zero-length lock write', async () => {
    const path = join(tempRoot(), 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    io.lockWrite = 'zero';
    await expect(lock.acquire()).rejects.toThrow(/short write/);
    expect(lock.isHeld).toBe(false);
    expect(() => readFileSync(path, 'utf8')).toThrow(/ENOENT/);
  });

  it('leaves an unreadable replacement lock untouched during release', async () => {
    const path = join(tempRoot(), 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    await lock.acquire();
    io.lockOpenError = true;
    await expect(lock.release()).resolves.toBeUndefined();
    expect(readFileSync(path, 'utf8')).toContain('"token"');
  });

  it('removes the lock and stays unheld when the initial directory fsync fails', async () => {
    const path = join(tempRoot(), 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    io.directorySyncError = true;
    await expect(lock.acquire()).rejects.toThrow(/EIO/);
    expect(lock.isHeld).toBe(false);
    expect(() => readFileSync(path, 'utf8')).toThrow(/ENOENT/);
  });

  it('rethrows a non-ENOENT rename failure during release', async () => {
    const path = join(tempRoot(), 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    await lock.acquire();
    io.renameError = true;
    await expect(lock.release()).rejects.toThrow(/EACCES/);
    expect(readFileSync(path, 'utf8')).toContain('"token"');
  });

  it('leaves a lock whose metadata read fails untouched during release', async () => {
    const path = join(tempRoot(), 'verifier.lock');
    const lock = new PolicyVerifierLock(path);
    await lock.acquire();
    io.lockStatError = true;
    await expect(lock.release()).resolves.toBeUndefined();
    expect(readFileSync(path, 'utf8')).toContain('"token"');
  });
});
