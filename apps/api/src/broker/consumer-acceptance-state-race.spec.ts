import { writeFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConsumerAcceptanceState,
  ConsumerAcceptanceStateError,
} from './consumer-acceptance-state.js';

const race = vi.hoisted(() => ({ enabled: false }));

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
      if (!race.enabled || typeof path !== 'string') {
        return actual.open(path, flags, mode);
      }
      if (path.endsWith('eacces.json')) {
        throw errno('EACCES');
      }
      if (path.endsWith('grow.json')) {
        const payload = Buffer.alloc(2_000, 0x78);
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
      }
      return actual.open(path, flags, mode);
    },
  };
});

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'consumer-state-race-'));
  directories.push(root);
  return root;
}

afterEach(() => {
  race.enabled = false;
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('consumer acceptance state read races', () => {
  it('maps an unexpected open error instead of treating it as missing', async () => {
    race.enabled = true;
    const state = new ConsumerAcceptanceState(join(tempRoot(), 'eacces.json'));
    await expect(state.read()).rejects.toThrow(/EACCES/);
  });

  it('rejects a file that grows past the post-read bound', async () => {
    race.enabled = true;
    const path = join(tempRoot(), 'grow.json');
    writeFileSync(path, '{}');
    const state = new ConsumerAcceptanceState(path);
    await expect(state.read()).rejects.toBeInstanceOf(ConsumerAcceptanceStateError);
  });
});
