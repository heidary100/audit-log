import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { parseStrictJson } from '../validation/strict-json.js';
import { writeFileAtomically } from './policy-challenge-store.js';

/**
 * Durable consumer-owned acceptance state. The last accepted attestation
 * sequence is stored in a `0600` file with atomic replacement. Missing,
 * malformed, oversized, loosened or non-monotonic state fails closed; there is
 * no silent reset. Recovery is an explicit operator action (`initialize` after
 * removing the corrupt file) and is never automatic.
 */

export type ConsumerAcceptanceStateErrorCode =
  | 'STATE_MISSING'
  | 'STATE_CORRUPT'
  | 'STATE_EXISTS'
  | 'STATE_NOT_MONOTONIC'
  | 'STATE_INVALID_SEQUENCE';

export class ConsumerAcceptanceStateError extends Error {
  readonly code: ConsumerAcceptanceStateErrorCode;

  constructor(code: ConsumerAcceptanceStateErrorCode, message: string) {
    super(message);
    this.name = 'ConsumerAcceptanceStateError';
    this.code = code;
  }
}

function stateError(
  code: ConsumerAcceptanceStateErrorCode,
  message: string,
): never {
  throw new ConsumerAcceptanceStateError(code, message);
}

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

const MAX_STATE_BYTES = 1_024;

async function readBounded(handle: FileHandle): Promise<Buffer> {
  const buffer = Buffer.alloc(MAX_STATE_BYTES + 1);
  let total = 0;
  for (;;) {
    const { bytesRead } = await handle.read(
      buffer,
      total,
      MAX_STATE_BYTES + 1 - total,
      null,
    );
    if (bytesRead === 0) {
      return buffer.subarray(0, total);
    }
    total += bytesRead;
  }
}

function assertSequence(sequence: number): void {
  if (!Number.isSafeInteger(sequence) || sequence < 0) {
    stateError(
      'STATE_INVALID_SEQUENCE',
      'accepted sequence must be a non-negative safe integer',
    );
  }
}

export class ConsumerAcceptanceState {
  private tail: Promise<void> = Promise.resolve();

  constructor(private readonly path: string) {}

  /** Resolves when every queued acceptance write has finished. */
  idle(): Promise<void> {
    return this.tail;
  }

  /**
   * Explicitly create the state file. Refuses to overwrite an existing file so
   * recovery from corruption requires an operator to remove it deliberately.
   */
  async initialize(initial = 0): Promise<void> {
    assertSequence(initial);
    try {
      const handle = await open(
        this.path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      await handle.close();
      return stateError(
        'STATE_EXISTS',
        'consumer acceptance state already exists; refusing to reset it silently',
      );
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) {
        if (isErrno(error, 'ELOOP')) {
          return stateError(
            'STATE_CORRUPT',
            'consumer acceptance state must not be a symbolic link',
          );
        }
        throw error;
      }
    }
    await writeFileAtomically(
      this.path,
      JSON.stringify({ sequence: initial }),
      { mode: 0o600, replace: false },
    );
  }

  /** Strictly read and validate the durable accepted sequence. */
  async read(): Promise<number> {
    let handle: FileHandle;
    try {
      handle = await open(
        this.path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        return stateError(
          'STATE_MISSING',
          'consumer acceptance state is missing; initialize it explicitly before starting ingestion',
        );
      }
      if (isErrno(error, 'ELOOP')) {
        return stateError(
          'STATE_CORRUPT',
          'consumer acceptance state must not be a symbolic link',
        );
      }
      throw error;
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) {
        return stateError(
          'STATE_CORRUPT',
          'consumer acceptance state must be a regular non-symlink file',
        );
      }
      if ((info.mode & 0o777) !== 0o600) {
        return stateError(
          'STATE_CORRUPT',
          'consumer acceptance state mode must be exactly 0600',
        );
      }
      if (info.size > MAX_STATE_BYTES) {
        return stateError('STATE_CORRUPT', 'consumer acceptance state is oversized');
      }
      const body = await readBounded(handle);
      if (body.byteLength > MAX_STATE_BYTES) {
        return stateError('STATE_CORRUPT', 'consumer acceptance state is oversized');
      }
      let parsed: unknown;
      try {
        parsed = parseStrictJson(body.toString('utf8')) as unknown;
      } catch {
        return stateError(
          'STATE_CORRUPT',
          'consumer acceptance state is not valid strict JSON',
        );
      }
      if (
        !isRecord(parsed) ||
        Object.keys(parsed).length !== 1 ||
        !('sequence' in parsed)
      ) {
        return stateError(
          'STATE_CORRUPT',
          'consumer acceptance state has an unexpected shape',
        );
      }
      const sequence = parsed['sequence'];
      if (
        typeof sequence !== 'number' ||
        !Number.isSafeInteger(sequence) ||
        sequence < 0
      ) {
        return stateError(
          'STATE_CORRUPT',
          'accepted sequence must be a non-negative safe integer',
        );
      }
      return sequence;
    } finally {
      await handle.close();
    }
  }

  /**
   * Persist a newly accepted sequence. The sequence must strictly advance the
   * durable value; a replayed, regressed or equal sequence is rejected.
   */
  accept(sequence: number): Promise<void> {
    const operation = this.tail.then(async () => {
      assertSequence(sequence);
      const current = await this.read();
      if (sequence <= current) {
        return stateError(
          'STATE_NOT_MONOTONIC',
          'accepted sequence must be greater than the durable sequence',
        );
      }
      await writeFileAtomically(
        this.path,
        JSON.stringify({ sequence }),
        { mode: 0o600, replace: true },
      );
    });
    this.tail = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }
}
