import { writeFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recoverStaleVerifierLock } from './policy-verifier-recovery.js';

const race = vi.hoisted(() => ({ enabled: false }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const [path, flags, mode] = args;
      if (!race.enabled || typeof path !== 'string' || !path.endsWith('grow.lock')) {
        return actual.open(path, flags, mode);
      }
      const payload = Buffer.alloc(5_000, 0x78);
      let served = false;
      return {
        stat: async () => ({ isFile: () => true, size: 0, mode: 0o100600 }),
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
    },
  };
});

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'verifier-recovery-race-'));
  directories.push(root);
  return root;
}

afterEach(() => {
  race.enabled = false;
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('verifier lock recovery read races', () => {
  it('rejects a lock that grows past the post-read bound', async () => {
    race.enabled = true;
    const path = join(tempRoot(), 'grow.lock');
    writeFileSync(path, '{}');
    await expect(
      recoverStaleVerifierLock({
        lockPath: path,
        confirmed: true,
        isProcessAlive: () => false,
      }),
    ).rejects.toMatchObject({ code: 'LOCK_CORRUPT' });
  });
});
