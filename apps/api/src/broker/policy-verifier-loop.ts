import { constants } from 'node:fs';
import { link, open, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { dirname, join } from 'node:path';
import { parseStrictJson } from '../validation/strict-json.js';
import {
  PolicyProbeError,
  policyBindingsEqual,
  resolvePolicyAttestationTiming,
  signPolicyAttestation,
  validatePolicyBinding,
  type PolicyAttestationResult,
  type PolicyAttestationTiming,
  type PolicyBinding,
  type PolicyChallenge,
  type PolicyFailureReason,
} from './policy-attestation.js';
import {
  PolicyChallengeStore,
  writeFileAtomically,
} from './policy-challenge-store.js';

/**
 * Policy-verifier protocol loop. This module is deliberately not wired into
 * the API, consumer or Compose runtime: it provides the single-active verifier
 * state machine, durable sequence allocation, bounded challenge processing,
 * signed success/failure attestations and bounded audit/status hooks.
 *
 * The verifier configuration is authoritative. A challenge can describe a
 * different expected policy, but the verifier never adopts it; the mismatch is
 * recorded as a signed failure bound to the challenge's own expectation.
 */

export type PolicyVerifierStateErrorCode =
  | 'SEQUENCE_MISSING'
  | 'SEQUENCE_CORRUPT'
  | 'SEQUENCE_EXISTS'
  | 'LOCK_HELD'
  | 'LOCK_FAILED'
  | 'NOT_STARTED'
  | 'ALREADY_STARTED'
  | 'INVALID_CONFIG';

export class PolicyVerifierStateError extends Error {
  readonly code: PolicyVerifierStateErrorCode;

  constructor(code: PolicyVerifierStateErrorCode, message: string) {
    super(message);
    this.name = 'PolicyVerifierStateError';
    this.code = code;
  }
}

function stateError(
  code: PolicyVerifierStateErrorCode,
  message: string,
): never {
  throw new PolicyVerifierStateError(code, message);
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

const MAX_SEQUENCE_STATE_BYTES = 1024;
const MAX_LOCK_FILE_BYTES = 4096;

async function readBoundedFromHandle(
  handle: Awaited<ReturnType<typeof open>>,
  maxBytes: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(maxBytes + 1);
  let total = 0;
  for (;;) {
    const { bytesRead } = await handle.read(buffer, total, maxBytes + 1 - total, null);
    if (bytesRead === 0) {
      break;
    }
    total += bytesRead;
  }
  return buffer.subarray(0, total);
}

async function writeAll(
  handle: Awaited<ReturnType<typeof open>>,
  data: string,
): Promise<void> {
  const buffer = Buffer.from(data, 'utf8');
  let offset = 0;
  while (offset < buffer.byteLength) {
    const { bytesWritten } = await handle.write(
      buffer,
      offset,
      buffer.byteLength - offset,
      null,
    );
    if (bytesWritten === 0) {
      throw new Error('short write');
    }
    offset += bytesWritten;
  }
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Durable monotonic verification sequence. The file is created explicitly;
 * a missing, malformed or loosened-mode file fails closed instead of silently
 * resetting to zero. Allocation is serialized in-process and the durable file
 * is written atomically before the sequence is used.
 */
export class PolicySequenceState {
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly path: string,
    private readonly mode = 0o600,
  ) {
    if (mode !== 0o600) {
      stateError('SEQUENCE_CORRUPT', 'sequence state mode must be exactly 0600');
    }
  }

  /** Resolves when every queued allocation has finished its durable write. */
  idle(): Promise<void> {
    return this.tail;
  }

  async initialize(initial = 0): Promise<void> {
    if (!Number.isSafeInteger(initial) || initial < 0) {
      return stateError('SEQUENCE_CORRUPT', 'initial sequence must be a non-negative safe integer');
    }
    try {
      await open(
        this.path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      ).then((handle) => handle.close());
      return stateError('SEQUENCE_EXISTS', 'sequence state already exists; refusing to reset it');
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) {
        if (isErrno(error, 'ELOOP')) {
          return stateError('SEQUENCE_CORRUPT', 'sequence state must not be a symbolic link');
        }
        throw error;
      }
    }
    await writeFileAtomically(this.path, JSON.stringify({ sequence: initial }), {
      mode: this.mode,
      replace: false,
    });
  }

  async read(): Promise<number> {
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(
        this.path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        return stateError(
          'SEQUENCE_MISSING',
          'sequence state is missing; restore it or initialize explicitly and document the reset',
        );
      }
      if (isErrno(error, 'ELOOP')) {
        return stateError('SEQUENCE_CORRUPT', 'sequence state must not be a symbolic link');
      }
      throw error;
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) {
        return stateError('SEQUENCE_CORRUPT', 'sequence state must be a regular non-symlink file');
      }
      if ((info.mode & 0o777) !== 0o600) {
        return stateError('SEQUENCE_CORRUPT', 'sequence state mode must be exactly 0600');
      }
      if (info.size > MAX_SEQUENCE_STATE_BYTES) {
        return stateError('SEQUENCE_CORRUPT', 'sequence state is oversized');
      }
      const body = await readBoundedFromHandle(handle, MAX_SEQUENCE_STATE_BYTES);
      if (body.byteLength > MAX_SEQUENCE_STATE_BYTES) {
        return stateError('SEQUENCE_CORRUPT', 'sequence state is oversized');
      }
      let parsed: unknown;
      try {
        parsed = parseStrictJson(body.toString('utf8')) as unknown;
      } catch {
        return stateError('SEQUENCE_CORRUPT', 'sequence state is not valid strict JSON');
      }
      if (
        !isRecord(parsed) ||
        Object.keys(parsed).length !== 1 ||
        !('sequence' in parsed)
      ) {
        return stateError('SEQUENCE_CORRUPT', 'sequence state has an unexpected shape');
      }
      const value = parsed['sequence'];
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        return stateError('SEQUENCE_CORRUPT', 'sequence must be a non-negative safe integer');
      }
      return value;
    } finally {
      await handle.close();
    }
  }

  async write(sequence: number): Promise<void> {
    if (!Number.isSafeInteger(sequence) || sequence < 0) {
      return stateError('SEQUENCE_CORRUPT', 'sequence must be a non-negative safe integer');
    }
    await writeFileAtomically(this.path, JSON.stringify({ sequence }), {
      mode: this.mode,
      replace: true,
    });
  }

  allocate(): Promise<number> {
    const operation = this.tail.then(async () => {
      const current = await this.read();
      const next = current + 1;
      if (!Number.isSafeInteger(next)) {
        return stateError('SEQUENCE_CORRUPT', 'sequence exhausted the safe integer range');
      }
      await this.write(next);
      return next;
    });
    this.tail = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }
}

interface LockRecord {
  readonly pid: number;
  readonly token: string;
  readonly createdAt: string;
}

export interface PolicyVerifierLockHooks {
  beforeReleaseRename?: () => Promise<void>;
  beforeRestore?: () => Promise<void>;
}

/**
 * Durable single-active-verifier lock. The file records an ownership token.
 * Release reads the lock from an open handle, renames it to a unique tombstone,
 * re-reads the tombstone and only removes it when the token still matches. If
 * the path was replaced, the replacement is restored and never deleted. No
 * stale takeover is attempted.
 */
export class PolicyVerifierLock {
  private held = false;
  private token: string | null = null;

  constructor(
    private readonly path: string,
    private readonly pid: number = process.pid,
    private readonly clock: () => Date = () => new Date(),
    private readonly hooks: PolicyVerifierLockHooks = {},
  ) {}

  get isHeld(): boolean {
    return this.held;
  }

  async acquire(): Promise<void> {
    if (this.held) {
      return stateError('LOCK_HELD', 'this verifier instance already holds the lock');
    }
    const token = randomUUID();
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(this.path, 'wx', 0o600);
    } catch (error) {
      if (isErrno(error, 'EEXIST')) {
        return stateError('LOCK_HELD', 'another verifier holds the lock; refusing to run concurrently');
      }
      return stateError('LOCK_FAILED', 'could not create the verifier lock');
    }
    try {
      await handle.chmod(0o600);
      await writeAll(
        handle,
        `${JSON.stringify({
          pid: this.pid,
          token,
          createdAt: this.clock().toISOString(),
        })}\n`,
      );
      await handle.sync();
    } catch (error) {
      await Promise.allSettled([handle.close(), rm(this.path, { force: true })]);
      throw error;
    }
    await handle.close();
    try {
      await syncDirectory(dirname(this.path));
    } catch (error) {
      await Promise.allSettled([rm(this.path, { force: true })]);
      throw error;
    }
    this.token = token;
    this.held = true;
  }

  async release(): Promise<void> {
    if (!this.held) {
      return;
    }
    const token = this.token;
    this.held = false;
    this.token = null;
    const parent = dirname(this.path);
    const tombstone = join(parent, `.release-${randomUUID()}`);
    const current = await this.readToken(this.path);
    if (current === null || current !== token) {
      return;
    }
    await this.hooks.beforeReleaseRename?.();
    try {
      await rename(this.path, tombstone);
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        return;
      }
      throw error;
    }
    const moved = await this.readToken(tombstone);
    if (moved === token) {
      await rm(tombstone, { force: true });
      await syncDirectory(parent);
      return;
    }
    // Another writer won the path (or the moved file is not our lock). Restore
    // the replacement instead of deleting it.
    await this.hooks.beforeRestore?.();
    try {
      await link(tombstone, this.path);
      await rm(tombstone, { force: true });
    } catch {
      // A concurrent replacement already occupies the path; leave it intact.
    }
    await syncDirectory(parent);
  }

  private async readToken(path: string): Promise<string | null> {
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch {
      // An absent lock and an unreadable/untrusted replacement are both treated
      // as "not our lock"; release leaves the path untouched.
      return null;
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) {
        return null;
      }
      const body = await readBoundedFromHandle(handle, MAX_LOCK_FILE_BYTES);
      if (body.byteLength > MAX_LOCK_FILE_BYTES) {
        return null;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString('utf8')) as unknown;
      } catch {
        return null;
      }
      if (!isRecord(parsed) || typeof parsed['token'] !== 'string') {
        return null;
      }
      return (parsed as unknown as LockRecord).token;
    } catch {
      return null;
    } finally {
      await handle.close();
    }
  }
}

export class VerificationTimeoutError extends Error {
  constructor() {
    super('policy verification timed out');
    this.name = 'VerificationTimeoutError';
  }
}

export interface PolicyVerifierTimers {
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, milliseconds: number): unknown;
  clearInterval(handle: unknown): void;
}

const SYSTEM_TIMERS: PolicyVerifierTimers = {
  setTimeout: (callback, milliseconds) => setTimeout(callback, milliseconds),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
  setInterval: (callback, milliseconds) => setInterval(callback, milliseconds),
  clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
};

export async function withVerificationTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  timers: Pick<PolicyVerifierTimers, 'setTimeout' | 'clearTimeout'> = SYSTEM_TIMERS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const handle = timers.setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new VerificationTimeoutError());
    }, timeoutMs);
    operation.then(
      (value) => {
        if (settled) {
          return;
        }
        settled = true;
        timers.clearTimeout(handle);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        timers.clearTimeout(handle);
        reject(error);
      },
    );
  });
}

export interface PolicyVerifierConfig {
  readonly expected: PolicyBinding;
  readonly timing?: Partial<PolicyAttestationTiming>;
  readonly maxChallengesPerIteration?: number;
}

interface ResolvedVerifierConfig {
  readonly expected: PolicyBinding;
  readonly timing: PolicyAttestationTiming;
  readonly maxChallengesPerIteration: number;
}

function resolveConfig(config: PolicyVerifierConfig): ResolvedVerifierConfig {
  const expected = validatePolicyBinding(config.expected);
  const timing = resolvePolicyAttestationTiming(config.timing);
  const max = config.maxChallengesPerIteration ?? 8;
  if (!Number.isSafeInteger(max) || max <= 0) {
    return stateError('INVALID_CONFIG', 'maxChallengesPerIteration must be a positive safe integer');
  }
  return { expected, timing, maxChallengesPerIteration: max };
}

export interface ReadOnlyPolicyProbeRequest {
  readonly challengeId: string;
  readonly consumerInstanceId: string;
  readonly replicaId: string;
  readonly expected: PolicyBinding;
}

export type ReadOnlyPolicyProbe = (
  request: ReadOnlyPolicyProbeRequest,
) => Promise<PolicyBinding>;

export type PolicyVerifierAuditEvent =
  | {
      readonly type: 'attestation';
      readonly challengeId: string;
      readonly consumerInstanceId: string;
      readonly replicaId: string;
      readonly sequence: number;
      readonly result: PolicyAttestationResult;
      readonly reason?: PolicyFailureReason;
      readonly durationMs: number;
    }
  | {
      readonly type: 'skipped';
      readonly challengeId: string;
      readonly reason: 'expired' | 'future_timestamp' | 'lifetime_exceeded';
    }
  | { readonly type: 'slow'; readonly durationMs: number }
  | { readonly type: 'iteration_error'; readonly code: string };

export interface PolicyVerifierAuditHook {
  record(event: PolicyVerifierAuditEvent): void | Promise<void>;
}

export interface PolicyVerifierLoopDependencies {
  readonly store: PolicyChallengeStore;
  readonly sequence: PolicySequenceState;
  readonly lock: PolicyVerifierLock;
  readonly keyId: string;
  readonly privateKey: KeyObject;
  readonly config: PolicyVerifierConfig;
  readonly probe: ReadOnlyPolicyProbe;
  readonly now?: () => Date;
  readonly monotonicNow?: () => number;
  readonly audit?: PolicyVerifierAuditHook;
  readonly timers?: PolicyVerifierTimers;
}

export type PolicyVerifierSkipReason =
  | 'expired'
  | 'future_timestamp'
  | 'lifetime_exceeded';

export interface PolicyVerifierOutcome {
  readonly challengeId: string;
  readonly status: 'attested' | 'skipped';
  readonly result?: PolicyAttestationResult;
  readonly reason?: PolicyFailureReason;
  readonly skipReason?: PolicyVerifierSkipReason;
  readonly sequence?: number;
  readonly durationMs: number;
}

export interface PolicyVerifierIterationResult {
  readonly processed: number;
  readonly skipped: number;
  readonly overlapped: boolean;
  readonly outcomes: readonly PolicyVerifierOutcome[];
}

function differsOnlyByFingerprint(left: PolicyBinding, right: PolicyBinding): boolean {
  return (
    left.environment === right.environment &&
    left.brokerCluster === right.brokerCluster &&
    left.vhost === right.vhost &&
    left.queue === right.queue &&
    left.policyFingerprint !== right.policyFingerprint
  );
}

export class PolicyVerifierLoop {
  private readonly config: ResolvedVerifierConfig;
  private readonly now: () => Date;
  private readonly monotonicNow: () => number;
  private readonly timers: PolicyVerifierTimers;
  private running = false;
  private inFlight: Promise<PolicyVerifierIterationResult> | null = null;
  private timer: unknown = undefined;

  constructor(private readonly dependencies: PolicyVerifierLoopDependencies) {
    this.config = resolveConfig(dependencies.config);
    this.now = dependencies.now ?? (() => new Date());
    this.monotonicNow = dependencies.monotonicNow ?? (() => performance.now());
    this.timers = dependencies.timers ?? SYSTEM_TIMERS;
  }

  get isRunning(): boolean {
    return this.running;
  }

  async start(): Promise<void> {
    if (this.running) {
      return stateError('ALREADY_STARTED', 'verifier loop is already running');
    }
    await this.dependencies.lock.acquire();
    try {
      await this.dependencies.sequence.read();
    } catch (error) {
      await this.dependencies.lock.release();
      throw error;
    }
    this.running = true;
    this.timer = this.timers.setInterval(() => {
      void this.tick().catch(() => undefined);
    }, this.config.timing.verifierIntervalMs);
  }

  /**
   * Stop scheduling, wait for the in-flight iteration and every queued durable
   * sequence write, then release the ownership-tokened lock. A successor
   * therefore observes a higher sequence with no duplicate.
   */
  async stop(): Promise<void> {
    if (!this.running) {
      return;
    }
    this.running = false;
    this.timers.clearInterval(this.timer);
    const inFlight = this.inFlight;
    if (inFlight !== null) {
      try {
        await inFlight;
      } catch {
        // The caller of runOnce observes the failure; shutdown still completes.
      }
    }
    await this.dependencies.sequence.idle();
    await this.dependencies.lock.release();
  }

  private async tick(): Promise<void> {
    try {
      await this.runOnce();
    } catch (error) {
      await this.audit({
        type: 'iteration_error',
        code:
          error instanceof PolicyVerifierStateError
            ? error.code
            : 'ITERATION_FAILED',
      });
    }
  }

  private async audit(event: PolicyVerifierAuditEvent): Promise<void> {
    if (this.dependencies.audit !== undefined) {
      await this.dependencies.audit.record(event);
    }
  }

  async runOnce(): Promise<PolicyVerifierIterationResult> {
    if (!this.running) {
      return stateError('NOT_STARTED', 'verifier loop must be started before an iteration');
    }
    if (this.inFlight !== null) {
      return { processed: 0, skipped: 0, overlapped: true, outcomes: [] };
    }
    const iteration = this.runIteration();
    this.inFlight = iteration;
    try {
      return await iteration;
    } finally {
      this.inFlight = null;
    }
  }

  private async runIteration(): Promise<PolicyVerifierIterationResult> {
    const iterationStarted = this.monotonicNow();
    // Reclaim expired documents and hostile entries before listing so a full
    // directory cannot permanently wedge the verifier.
    await this.dependencies.store.cleanupExpired(this.now());
    const challenges = (await this.dependencies.store.listChallenges())
      .sort(
        (left, right) =>
          Date.parse(left.issuedAt) - Date.parse(right.issuedAt) ||
          left.challengeId.localeCompare(right.challengeId),
      )
      .slice(0, this.config.maxChallengesPerIteration);
    const outcomes: PolicyVerifierOutcome[] = [];
    for (const challenge of challenges) {
      outcomes.push(await this.processChallenge(challenge));
    }
    const elapsed = this.monotonicNow() - iterationStarted;
    if (elapsed > this.config.timing.watchdogMs) {
      await this.audit({ type: 'slow', durationMs: elapsed });
    }
    return {
      processed: outcomes.filter((outcome) => outcome.status === 'attested').length,
      skipped: outcomes.filter((outcome) => outcome.status === 'skipped').length,
      overlapped: false,
      outcomes,
    };
  }

  private async processChallenge(challenge: PolicyChallenge): Promise<PolicyVerifierOutcome> {
    const started = this.monotonicNow();
    const now = this.now();
    const nowMs = now.getTime();
    const issuedMs = Date.parse(challenge.issuedAt);
    const expiresMs = Date.parse(challenge.expiresAt);
    if (issuedMs > nowMs + this.config.timing.clockSkewMs) {
      await this.dependencies.store.removeChallenge(challenge.challengeId);
      await this.audit({
        type: 'skipped',
        challengeId: challenge.challengeId,
        reason: 'future_timestamp',
      });
      return {
        challengeId: challenge.challengeId,
        status: 'skipped',
        skipReason: 'future_timestamp',
        durationMs: this.monotonicNow() - started,
      };
    }
    if (expiresMs <= nowMs) {
      await this.dependencies.store.removeChallenge(challenge.challengeId);
      await this.audit({
        type: 'skipped',
        challengeId: challenge.challengeId,
        reason: 'expired',
      });
      return {
        challengeId: challenge.challengeId,
        status: 'skipped',
        skipReason: 'expired',
        durationMs: this.monotonicNow() - started,
      };
    }
    if (
      expiresMs - issuedMs >
      this.config.timing.challengeLifetimeMs
    ) {
      await this.dependencies.store.removeChallenge(challenge.challengeId);
      await this.audit({
        type: 'skipped',
        challengeId: challenge.challengeId,
        reason: 'lifetime_exceeded',
      });
      return {
        challengeId: challenge.challengeId,
        status: 'skipped',
        skipReason: 'lifetime_exceeded',
        durationMs: this.monotonicNow() - started,
      };
    }

    let result: PolicyAttestationResult;
    let reason: PolicyFailureReason | undefined;
    let expected = this.config.expected;
    let observed: PolicyBinding | null = null;
    if (!policyBindingsEqual(challenge.expected, this.config.expected)) {
      // Bind the signed failure to the challenge's own expectation and never
      // disclose the verifier's configured binding.
      result = 'failure';
      reason = 'binding_mismatch';
      expected = challenge.expected;
    } else {
      try {
        observed = validatePolicyBinding(
          await withVerificationTimeout(
            this.dependencies.probe({
              challengeId: challenge.challengeId,
              consumerInstanceId: challenge.consumerInstanceId,
              replicaId: challenge.replicaId,
              expected: this.config.expected,
            }),
            this.config.timing.verificationTimeoutMs,
            this.timers,
          ),
        );
        if (policyBindingsEqual(observed, this.config.expected)) {
          result = 'success';
        } else {
          result = 'failure';
          reason = differsOnlyByFingerprint(observed, this.config.expected)
            ? 'fingerprint_mismatch'
            : 'policy_mismatch';
        }
      } catch (error) {
        result = 'failure';
        observed = null;
        reason =
          error instanceof VerificationTimeoutError
            ? 'verification_timeout'
            : error instanceof PolicyProbeError
              ? error.reason
              : 'verification_error';
      }
    }

    const signingNow = this.now();
    if (signingNow.getTime() >= expiresMs) {
      await this.dependencies.store.removeChallenge(challenge.challengeId);
      await this.audit({
        type: 'skipped',
        challengeId: challenge.challengeId,
        reason: 'expired',
      });
      return {
        challengeId: challenge.challengeId,
        status: 'skipped',
        skipReason: 'expired',
        durationMs: this.monotonicNow() - started,
      };
    }

    const sequence = await this.dependencies.sequence.allocate();
    const attestation = signPolicyAttestation(
      {
        challenge,
        expected,
        sequence,
        result,
        observed,
        ...(reason === undefined ? {} : { reason }),
        keyId: this.dependencies.keyId,
        now: signingNow,
        timing: this.config.timing,
      },
      this.dependencies.privateKey,
    );
    await this.dependencies.store.writeAttestation(attestation);
    await this.dependencies.store.removeChallenge(challenge.challengeId);
    const durationMs = this.monotonicNow() - started;
    await this.audit({
      type: 'attestation',
      challengeId: challenge.challengeId,
      consumerInstanceId: challenge.consumerInstanceId,
      replicaId: challenge.replicaId,
      sequence,
      result,
      ...(reason === undefined ? {} : { reason }),
      durationMs,
    });
    return {
      challengeId: challenge.challengeId,
      status: 'attested',
      result,
      ...(reason === undefined ? {} : { reason }),
      sequence,
      durationMs,
    };
  }
}
