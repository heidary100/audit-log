import { constants } from 'node:fs';
import { open, unlink, type FileHandle } from 'node:fs/promises';
import { parseStrictJson } from '../validation/strict-json.js';
import type { PolicySequenceState } from './policy-verifier-loop.js';

/**
 * Explicit verifier recovery commands. Nothing here is automatic: a stale lock
 * is removed only after the operator confirms and the recorded process is
 * provably not alive. A live lock is never removed. Sequence initialization is
 * explicit and the reviewed durable-sequence module still refuses to reset an
 * existing file.
 */

export type VerifierRecoveryErrorCode =
  | 'CONFIRMATION_REQUIRED'
  | 'LOCK_LIVE'
  | 'LOCK_CORRUPT';

export class VerifierRecoveryError extends Error {
  readonly code: VerifierRecoveryErrorCode;

  constructor(code: VerifierRecoveryErrorCode, message: string) {
    super(message);
    this.name = 'VerifierRecoveryError';
    this.code = code;
  }
}

const MAX_LOCK_FILE_BYTES = 4_096;

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** ESRCH means no such process; any other signal error is treated as alive. */
export function defaultIsProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !isErrno(error, 'ESRCH');
  }
}

async function readBounded(handle: FileHandle): Promise<Buffer> {
  const buffer = Buffer.alloc(MAX_LOCK_FILE_BYTES + 1);
  let total = 0;
  for (;;) {
    const { bytesRead } = await handle.read(
      buffer,
      total,
      MAX_LOCK_FILE_BYTES + 1 - total,
      null,
    );
    if (bytesRead === 0) {
      return buffer.subarray(0, total);
    }
    total += bytesRead;
  }
}

export interface StaleVerifierLockRecoveryOptions {
  readonly lockPath: string;
  readonly confirmed: boolean;
  readonly isProcessAlive?: (pid: number) => boolean;
  readonly remove?: (path: string) => Promise<void>;
}

export interface StaleVerifierLockRecoveryResult {
  readonly recovered: boolean;
  readonly pid?: number;
}

export async function recoverStaleVerifierLock(
  options: StaleVerifierLockRecoveryOptions,
): Promise<StaleVerifierLockRecoveryResult> {
  let handle: FileHandle;
  try {
    handle = await open(
      options.lockPath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      return { recovered: false };
    }
    throw new VerifierRecoveryError(
      'LOCK_CORRUPT',
      'verifier lock could not be read safely',
    );
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || (info.mode & 0o777) !== 0o600) {
      throw new VerifierRecoveryError(
        'LOCK_CORRUPT',
        'verifier lock must be a regular 0600 file',
      );
    }
    if (info.size > MAX_LOCK_FILE_BYTES) {
      throw new VerifierRecoveryError(
        'LOCK_CORRUPT',
        'verifier lock is oversized',
      );
    }
    const body = await readBounded(handle);
    if (body.byteLength > MAX_LOCK_FILE_BYTES) {
      throw new VerifierRecoveryError(
        'LOCK_CORRUPT',
        'verifier lock is oversized',
      );
    }
    let parsed: unknown;
    try {
      parsed = parseStrictJson(body.toString('utf8')) as unknown;
    } catch {
      throw new VerifierRecoveryError(
        'LOCK_CORRUPT',
        'verifier lock is not valid strict JSON',
      );
    }
    if (
      !isRecord(parsed) ||
      typeof parsed['pid'] !== 'number' ||
      !Number.isSafeInteger(parsed['pid']) ||
      parsed['pid'] <= 0
    ) {
      throw new VerifierRecoveryError(
        'LOCK_CORRUPT',
        'verifier lock does not record a valid pid',
      );
    }
    const pid = parsed['pid'];
    const isAlive = options.isProcessAlive ?? defaultIsProcessAlive;
    if (isAlive(pid)) {
      throw new VerifierRecoveryError(
        'LOCK_LIVE',
        'the recorded verifier process is still alive; refusing to remove the lock',
      );
    }
    if (!options.confirmed) {
      throw new VerifierRecoveryError(
        'CONFIRMATION_REQUIRED',
        'stale-lock removal requires explicit operator confirmation',
      );
    }
    await (options.remove ?? unlink)(options.lockPath);
    return { recovered: true, pid };
  } finally {
    await handle.close();
  }
}

/** Explicit sequence initialization; refuses to reset an existing file. */
export async function initializeVerifierSequence(
  sequence: Pick<PolicySequenceState, 'initialize'>,
  initial: number,
  confirmed: boolean,
): Promise<void> {
  if (!confirmed) {
    throw new VerifierRecoveryError(
      'CONFIRMATION_REQUIRED',
      'sequence initialization requires explicit operator confirmation',
    );
  }
  await sequence.initialize(initial);
}
