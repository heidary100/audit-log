import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  VerifierRecoveryError,
  defaultIsProcessAlive,
  initializeVerifierSequence,
  recoverStaleVerifierLock,
} from './policy-verifier-recovery.js';

const directories: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'verifier-recovery-'));
  directories.push(root);
  return root;
}

function lockFile(body: string, mode = 0o600): string {
  const path = join(tempRoot(), 'verifier.lock');
  writeFileSync(path, body, { mode });
  chmodSync(path, mode);
  return path;
}

async function expectCode(
  operation: () => Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(VerifierRecoveryError);
    expect((error as VerifierRecoveryError).code).toBe(code);
    return;
  }
  throw new Error('expected a VerifierRecoveryError');
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('stale verifier lock recovery', () => {
  it('returns not-recovered when the lock is already absent', async () => {
    await expect(
      recoverStaleVerifierLock({
        lockPath: join(tempRoot(), 'missing.lock'),
        confirmed: true,
      }),
    ).resolves.toEqual({ recovered: false });
  });

  it('removes a confirmed stale lock after checking the pid', async () => {
    const lockPath = lockFile('{"pid":999999,"token":"t","createdAt":"2026-12-13T00:00:00.000Z"}');
    const remove = vi.fn(async () => undefined);
    await expect(
      recoverStaleVerifierLock({
        lockPath,
        confirmed: true,
        isProcessAlive: () => false,
        remove,
      }),
    ).resolves.toEqual({ recovered: true, pid: 999999 });
    expect(remove).toHaveBeenCalledWith(lockPath);
  });

  it('never removes a live lock, even when confirmed', async () => {
    const lockPath = lockFile(
      `{"pid":${process.pid},"token":"t","createdAt":"2026-12-13T00:00:00.000Z"}`,
    );
    await expectCode(
      () => recoverStaleVerifierLock({ lockPath, confirmed: true }),
      'LOCK_LIVE',
    );
  });

  it('removes a stale lock with the default unlink', async () => {
    const lockPath = lockFile('{"pid":999999}');
    await expect(
      recoverStaleVerifierLock({
        lockPath,
        confirmed: true,
        isProcessAlive: () => false,
      }),
    ).resolves.toEqual({ recovered: true, pid: 999999 });
    await expect(
      recoverStaleVerifierLock({ lockPath, confirmed: true }),
    ).resolves.toEqual({ recovered: false });
  });

  it('requires explicit confirmation for a stale lock', async () => {
    const lockPath = lockFile(
      '{"pid":999999,"token":"t","createdAt":"2026-12-13T00:00:00.000Z"}',
    );
    await expectCode(
      () =>
        recoverStaleVerifierLock({
          lockPath,
          confirmed: false,
          isProcessAlive: () => false,
        }),
      'CONFIRMATION_REQUIRED',
    );
  });

  it('fails closed on a corrupt, loosened, oversized or non-regular lock', async () => {
    await expectCode(
      () =>
        recoverStaleVerifierLock({
          lockPath: lockFile('not json'),
          confirmed: true,
        }),
      'LOCK_CORRUPT',
    );
    await expectCode(
      () =>
        recoverStaleVerifierLock({
          lockPath: lockFile('{"pid":1}', 0o644),
          confirmed: true,
        }),
      'LOCK_CORRUPT',
    );
    await expectCode(
      () =>
        recoverStaleVerifierLock({
          lockPath: lockFile('{"pid":0}'),
          confirmed: true,
        }),
      'LOCK_CORRUPT',
    );
    await expectCode(
      () =>
        recoverStaleVerifierLock({
          lockPath: lockFile(`{"pid":999999,"pad":"${'x'.repeat(5_000)}"}`),
          confirmed: true,
        }),
      'LOCK_CORRUPT',
    );
    const directory = tempRoot();
    await expectCode(
      () => recoverStaleVerifierLock({ lockPath: directory, confirmed: true }),
      'LOCK_CORRUPT',
    );
    const symlinkRoot = tempRoot();
    const target = join(symlinkRoot, 'target');
    writeFileSync(target, '{"pid":999999}');
    const link = join(symlinkRoot, 'link');
    symlinkSync(target, link);
    await expectCode(
      () => recoverStaleVerifierLock({ lockPath: link, confirmed: true }),
      'LOCK_CORRUPT',
    );
  });

  it('propagates an unexpected removal failure', async () => {
    const lockPath = lockFile('{"pid":999999}');
    await expect(
      recoverStaleVerifierLock({
        lockPath,
        confirmed: true,
        isProcessAlive: () => false,
        remove: async () => {
          throw new Error('EACCES');
        },
      }),
    ).rejects.toThrow(/EACCES/);
  });
});

describe('default process liveness check', () => {
  it('treats a signalable process as alive', () => {
    vi.spyOn(process, 'kill').mockReturnValue(true);
    expect(defaultIsProcessAlive(1234)).toBe(true);
  });

  it('treats ESRCH as not alive', () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      const error = new Error('ESRCH') as NodeJS.ErrnoException;
      error.code = 'ESRCH';
      throw error;
    });
    expect(defaultIsProcessAlive(1234)).toBe(false);
  });

  it('treats a permission error as alive', () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      const error = new Error('EPERM') as NodeJS.ErrnoException;
      error.code = 'EPERM';
      throw error;
    });
    expect(defaultIsProcessAlive(1234)).toBe(true);
  });
});

describe('explicit sequence initialization', () => {
  it('requires confirmation and refuses to reset an existing sequence', async () => {
    const sequence = { initialize: vi.fn(async () => undefined) };
    await expectCode(
      () => initializeVerifierSequence(sequence, 0, false),
      'CONFIRMATION_REQUIRED',
    );
    expect(sequence.initialize).not.toHaveBeenCalled();
    await expect(initializeVerifierSequence(sequence, 5, true)).resolves.toBeUndefined();
    expect(sequence.initialize).toHaveBeenCalledWith(5);

    const existing = {
      initialize: async (): Promise<void> => {
        throw new Error('SEQUENCE_EXISTS');
      },
    };
    await expect(initializeVerifierSequence(existing, 0, true)).rejects.toThrow(
      /SEQUENCE_EXISTS/,
    );
  });
});
