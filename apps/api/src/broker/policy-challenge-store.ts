import { constants } from 'node:fs';
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import {
  MAX_POLICY_DOCUMENT_BYTES,
  parsePolicyAttestation,
  parsePolicyChallenge,
  serializePolicyDocument,
  validatePolicyAttestation,
  validatePolicyChallenge,
  type PolicyAttestation,
  type PolicyChallenge,
} from './policy-attestation.js';

/**
 * Filesystem transport for the policy-attestation protocol.
 *
 * The challenge directory is consumer-writable and verifier-read-only; the
 * attestation directory is verifier-writable and consumer-read-only. Only
 * canonical, schema-validated policy documents are written. Files are created
 * with explicit modes, are size-bounded, and are installed atomically
 * (temp file, file fsync, link/rename, directory fsync). Symbolic links and
 * path traversal names are rejected.
 *
 * The Phase 1 transport assumes a same-uid deployment: the OS does not separate
 * the consumer from the verifier unless the operator provisions distinct
 * identities and ACLs (Phase 2). The documented flooding bounds protect
 * against cooperating or accidental writers, not a hostile writer with
 * directory access.
 */

export type PolicyChallengeStoreErrorCode =
  | 'INVALID_PATH'
  | 'SYMLINK'
  | 'NOT_FOUND'
  | 'NOT_A_DIRECTORY'
  | 'INSECURE_DIRECTORY'
  | 'UNREADABLE'
  | 'NOT_INITIALIZED'
  | 'TOO_LARGE'
  | 'BOUND_EXCEEDED'
  | 'RATE_LIMITED'
  | 'INVALID_DOCUMENT'
  | 'WRITE_FAILED';

export class PolicyChallengeStoreError extends Error {
  readonly code: PolicyChallengeStoreErrorCode;

  constructor(code: PolicyChallengeStoreErrorCode, message: string) {
    super(message);
    this.name = 'PolicyChallengeStoreError';
    this.code = code;
  }
}

function storeError(
  code: PolicyChallengeStoreErrorCode,
  message: string,
): never {
  throw new PolicyChallengeStoreError(code, message);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SAFE_DOCUMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json$/;

function assertId(value: string): string {
  if (!SAFE_ID.test(value) || value.includes('..')) {
    return storeError('INVALID_PATH', 'document identifier is not a safe file name');
  }
  return value;
}

function documentPath(root: string, id: string): string {
  return join(root, `${assertId(id)}.json`);
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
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

async function assertSafeTarget(path: string): Promise<boolean> {
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(path);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      return false;
    }
    throw error;
  }
  if (info.isSymbolicLink()) {
    return storeError('SYMLINK', 'refusing a symbolic-link target');
  }
  if (info.isDirectory()) {
    return storeError('WRITE_FAILED', 'target path is a directory');
  }
  return true;
}

async function lstatOrNull(path: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(path);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      return null;
    }
    throw error;
  }
}

async function removeAgedEntry(path: string, directory: boolean): Promise<boolean> {
  try {
    if (directory) {
      await rmdir(path);
    } else {
      await unlink(path);
    }
    return true;
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      return false;
    }
    if (directory && isErrno(error, 'ENOTEMPTY')) {
      return false;
    }
    throw error;
  }
}

/** Age from the older of mtime/ctime so a future mtime cannot defer reclamation. */
function isOlderThan(info: Awaited<ReturnType<typeof lstat>>, nowMs: number, ageMs: number): boolean {
  return nowMs - Math.min(Number(info.mtimeMs), Number(info.ctimeMs)) >= ageMs;
}

export interface AtomicWriteOptions {
  readonly mode?: number;
  readonly replace?: boolean;
}

/**
 * Install bytes atomically at an arbitrary path. Parent symlinks are resolved
 * through `realpath`; the final component must not be a symbolic link. The
 * exact mode is applied on the open handle before fsync, so a permissive umask
 * cannot loosen it. A failed write leaves no temp file and never replaces the
 * target unless `replace` is explicitly requested.
 */
export async function writeFileAtomically(
  path: string,
  data: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const mode = options.mode ?? 0o600;
  const replace = options.replace ?? true;
  const parent = dirname(path);
  const realParent = await realpath(parent);
  if (realParent !== resolve(parent)) {
    return storeError('SYMLINK', 'parent path resolves through a symbolic link');
  }
  const target = join(realParent, basename(path));
  await assertSafeTarget(target);
  const temp = join(realParent, `.tmp-${randomUUID()}`);
  try {
    const handle = await open(temp, 'wx', mode);
    try {
      await handle.chmod(mode);
      await writeAll(handle, data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (replace) {
      await rename(temp, target);
    } else {
      try {
        await link(temp, target);
      } finally {
        await unlink(temp);
      }
    }
    await syncDirectory(realParent);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

export class ChallengeRateLimiter {
  private readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly attempts = new Map<string, number[]>();

  constructor(maxPerWindow: number, windowMs: number, maxEntries = 1_024) {
    if (
      !Number.isSafeInteger(maxPerWindow) ||
      maxPerWindow <= 0 ||
      !Number.isSafeInteger(windowMs) ||
      windowMs <= 0 ||
      !Number.isSafeInteger(maxEntries) ||
      maxEntries <= 0
    ) {
      throw new PolicyChallengeStoreError(
        'INVALID_DOCUMENT',
        'rate-limit values must be positive safe integers',
      );
    }
    this.maxPerWindow = maxPerWindow;
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
  }

  /** Number of instance windows currently retained (bounded by maxEntries). */
  get size(): number {
    return this.attempts.size;
  }

  allow(instanceId: string, nowMs: number): boolean {
    this.evictExpired(nowMs);
    let history = this.attempts.get(instanceId);
    if (history === undefined) {
      if (this.attempts.size >= this.maxEntries) {
        this.evictOldest();
      }
      history = [];
    }
    const cutoff = nowMs - this.windowMs;
    const active = history.filter((timestamp) => timestamp > cutoff);
    if (active.length >= this.maxPerWindow) {
      this.attempts.set(instanceId, active);
      return false;
    }
    active.push(nowMs);
    this.attempts.set(instanceId, active);
    return true;
  }

  reset(instanceId?: string): void {
    if (instanceId === undefined) {
      this.attempts.clear();
      return;
    }
    this.attempts.delete(instanceId);
  }

  private evictExpired(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    for (const [instanceId, history] of this.attempts) {
      const last = history[history.length - 1]!;
      if (last <= cutoff) {
        this.attempts.delete(instanceId);
      }
    }
  }

  private evictOldest(): void {
    let oldestId = '';
    let oldestTimestamp = Number.POSITIVE_INFINITY;
    for (const [instanceId, history] of this.attempts) {
      const last = history[history.length - 1]!;
      if (last < oldestTimestamp) {
        oldestTimestamp = last;
        oldestId = instanceId;
      }
    }
    this.attempts.delete(oldestId);
  }
}

/**
 * Directory modes accepted by the transport. Phase 1 defaults to a same-uid
 * 0700 directory. Phase 2 may provision a distinct-uid shared directory: the
 * consumer-owned challenge directory is setgid/group-writable (2770) and the
 * verifier-owned attestation directory is setgid/group-readable (2750).
 */
export type PolicyDirectoryMode = 0o700 | 0o2770 | 0o2750;

/** Document modes accepted by the transport. */
export type PolicyDocumentMode = 0o600 | 0o640 | 0o644;

const CHALLENGE_DIRECTORY_MODES: readonly PolicyDirectoryMode[] = [0o700, 0o2770];
const ATTESTATION_DIRECTORY_MODES: readonly PolicyDirectoryMode[] = [0o700, 0o2750];
const CHALLENGE_DOCUMENT_MODES: readonly PolicyDocumentMode[] = [0o600, 0o640];
const ATTESTATION_DOCUMENT_MODES: readonly PolicyDocumentMode[] = [
  0o600, 0o640, 0o644,
];

function formatMode(mode: number): string {
  return mode.toString(8).padStart(4, '0');
}

export interface PolicyChallengeStoreOptions {
  readonly maxFileBytes?: number;
  readonly maxFiles?: number;
  /** Legacy alias for `attestationDocumentMode`; 0640 is now accepted too. */
  readonly attestationMode?: PolicyDocumentMode;
  readonly orphanMaxAgeMs?: number;
  readonly maxDocumentRetentionMs?: number;
  readonly maxCleanupEntries?: number;
  /** Legacy shared owner expectation for both directories. */
  readonly expectedUid?: number;
  readonly challengeExpectedUid?: number;
  readonly attestationExpectedUid?: number;
  readonly challengeDirectoryMode?: PolicyDirectoryMode;
  readonly attestationDirectoryMode?: PolicyDirectoryMode;
  readonly challengeDocumentMode?: PolicyDocumentMode;
  readonly attestationDocumentMode?: PolicyDocumentMode;
  readonly rateLimiter?: ChallengeRateLimiter;
  readonly now?: () => number;
}

interface ResolvedStoreOptions {
  readonly maxFileBytes: number;
  readonly maxFiles: number;
  readonly attestationDocumentMode: PolicyDocumentMode;
  readonly challengeDocumentMode: PolicyDocumentMode;
  readonly challengeDirectoryMode: PolicyDirectoryMode;
  readonly attestationDirectoryMode: PolicyDirectoryMode;
  readonly orphanMaxAgeMs: number;
  readonly maxDocumentRetentionMs: number;
  readonly maxCleanupEntries: number;
  readonly challengeExpectedUid: number | undefined;
  readonly attestationExpectedUid: number | undefined;
  readonly rateLimiter: ChallengeRateLimiter;
  readonly now: () => number;
}

function resolveOptions(options: PolicyChallengeStoreOptions): ResolvedStoreOptions {
  const maxFileBytes = options.maxFileBytes ?? MAX_POLICY_DOCUMENT_BYTES;
  const maxFiles = options.maxFiles ?? 64;
  const defaultUid =
    typeof process.getuid === 'function' ? process.getuid() : undefined;
  const attestationDocumentMode =
    options.attestationDocumentMode ?? options.attestationMode ?? 0o600;
  const challengeDocumentMode = options.challengeDocumentMode ?? 0o600;
  const challengeDirectoryMode = options.challengeDirectoryMode ?? 0o700;
  const attestationDirectoryMode = options.attestationDirectoryMode ?? 0o700;
  const orphanMaxAgeMs = options.orphanMaxAgeMs ?? 300_000;
  const maxDocumentRetentionMs = options.maxDocumentRetentionMs ?? 300_000;
  const maxCleanupEntries = options.maxCleanupEntries ?? 128;
  const challengeExpectedUid =
    options.challengeExpectedUid ?? options.expectedUid ?? defaultUid;
  const attestationExpectedUid =
    options.attestationExpectedUid ?? options.expectedUid ?? defaultUid;
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes <= 0) {
    storeError('INVALID_DOCUMENT', 'maxFileBytes must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxFiles) || maxFiles <= 0) {
    storeError('INVALID_DOCUMENT', 'maxFiles must be a positive safe integer');
  }
  if (!ATTESTATION_DOCUMENT_MODES.includes(attestationDocumentMode)) {
    storeError('INVALID_DOCUMENT', 'attestation document mode must be 0600, 0640 or 0644');
  }
  if (!CHALLENGE_DOCUMENT_MODES.includes(challengeDocumentMode)) {
    storeError('INVALID_DOCUMENT', 'challenge document mode must be 0600 or 0640');
  }
  if (!CHALLENGE_DIRECTORY_MODES.includes(challengeDirectoryMode)) {
    storeError('INVALID_DOCUMENT', 'challenge directory mode must be exactly 0700 or 2770');
  }
  if (!ATTESTATION_DIRECTORY_MODES.includes(attestationDirectoryMode)) {
    storeError('INVALID_DOCUMENT', 'attestation directory mode must be exactly 0700 or 2750');
  }
  if (!Number.isSafeInteger(orphanMaxAgeMs) || orphanMaxAgeMs <= 0) {
    storeError('INVALID_DOCUMENT', 'orphanMaxAgeMs must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxDocumentRetentionMs) || maxDocumentRetentionMs <= 0) {
    storeError('INVALID_DOCUMENT', 'maxDocumentRetentionMs must be a positive safe integer');
  }
  if (!Number.isSafeInteger(maxCleanupEntries) || maxCleanupEntries <= 0) {
    storeError('INVALID_DOCUMENT', 'maxCleanupEntries must be a positive safe integer');
  }
  for (const [label, uid] of [
    ['challengeExpectedUid', challengeExpectedUid],
    ['attestationExpectedUid', attestationExpectedUid],
  ] as const) {
    if (uid !== undefined && (!Number.isSafeInteger(uid) || uid < 0)) {
      storeError('INVALID_DOCUMENT', `${label} must be a non-negative safe integer`);
    }
  }
  return {
    maxFileBytes,
    maxFiles,
    attestationDocumentMode,
    challengeDocumentMode,
    challengeDirectoryMode,
    attestationDirectoryMode,
    orphanMaxAgeMs,
    maxDocumentRetentionMs,
    maxCleanupEntries,
    challengeExpectedUid,
    attestationExpectedUid,
    rateLimiter: options.rateLimiter ?? new ChallengeRateLimiter(8, 30_000),
    now: options.now ?? (() => Date.now()),
  };
}

async function prepareDirectory(
  path: string,
  expectedUid: number | undefined,
  expectedMode: PolicyDirectoryMode,
): Promise<string> {
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(path);
  } catch (error) {
    if (!isErrno(error, 'ENOENT')) {
      throw error;
    }
    await mkdir(path, { recursive: true, mode: expectedMode });
    await chmod(path, expectedMode);
    info = await lstat(path);
  }
  if (info.isSymbolicLink()) {
    return storeError('SYMLINK', 'directory path must not be a symbolic link');
  }
  if (!info.isDirectory()) {
    return storeError('NOT_A_DIRECTORY', 'store path must be a directory');
  }
  if ((info.mode & 0o7777) !== expectedMode) {
    return storeError(
      'INSECURE_DIRECTORY',
      `directory mode must be exactly ${formatMode(expectedMode)}`,
    );
  }
  if (expectedUid !== undefined && info.uid !== expectedUid) {
    return storeError('INSECURE_DIRECTORY', 'directory owner does not match the expected uid');
  }
  const real = await realpath(path);
  if (real !== resolve(path)) {
    return storeError('SYMLINK', 'directory path resolves through a symbolic link');
  }
  return real;
}

export class PolicyChallengeStore {
  private readonly options: ResolvedStoreOptions;
  private tail: Promise<void> = Promise.resolve();
  private challengeRoot: string | null = null;
  private attestationRoot: string | null = null;

  constructor(
    private readonly challengeDirectory: string,
    private readonly attestationDirectory: string,
    options: PolicyChallengeStoreOptions = {},
  ) {
    this.options = resolveOptions(options);
  }

  async initialize(): Promise<void> {
    this.challengeRoot = await prepareDirectory(
      this.challengeDirectory,
      this.options.challengeExpectedUid,
      this.options.challengeDirectoryMode,
    );
    this.attestationRoot = await prepareDirectory(
      this.attestationDirectory,
      this.options.attestationExpectedUid,
      this.options.attestationDirectoryMode,
    );
  }

  private roots(): { readonly challenge: string; readonly attestation: string } {
    if (this.challengeRoot === null || this.attestationRoot === null) {
      return storeError('NOT_INITIALIZED', 'policy challenge store is not initialized');
    }
    return { challenge: this.challengeRoot, attestation: this.attestationRoot };
  }

  /**
   * Serialize mutating operations in-process so concurrent capacity checks
   * cannot both admit a write past the bound. Cross-process writers remain a
   * documented same-uid/operator-local limitation.
   */
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async readBounded(path: string): Promise<string> {
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch (error) {
      if (isErrno(error, 'ENOENT')) {
        return storeError('NOT_FOUND', 'policy document does not exist');
      }
      if (isErrno(error, 'ELOOP')) {
        return storeError('SYMLINK', 'policy document must not be a symbolic link');
      }
      return storeError('UNREADABLE', 'policy document could not be opened');
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) {
        return storeError('INVALID_DOCUMENT', 'policy document must be a regular file');
      }
      if (info.size > this.options.maxFileBytes) {
        return storeError('TOO_LARGE', 'policy document exceeds the file-size bound');
      }
      const buffer = Buffer.alloc(this.options.maxFileBytes + 1);
      let total = 0;
      for (;;) {
        const { bytesRead } = await handle.read(
          buffer,
          total,
          this.options.maxFileBytes + 1 - total,
          null,
        );
        if (bytesRead === 0) {
          break;
        }
        total += bytesRead;
      }
      if (total > this.options.maxFileBytes) {
        return storeError('TOO_LARGE', 'policy document exceeds the file-size bound');
      }
      return buffer.subarray(0, total).toString('utf8');
    } catch (error) {
      if (error instanceof PolicyChallengeStoreError) {
        throw error;
      }
      return storeError('UNREADABLE', 'policy document could not be read');
    } finally {
      await handle.close();
    }
  }

  private async assertCapacity(root: string): Promise<void> {
    const entries = await readdir(root);
    if (entries.length >= this.options.maxFiles) {
      return storeError('BOUND_EXCEEDED', 'policy document directory reached its file bound');
    }
  }

  writeChallenge(challenge: PolicyChallenge): Promise<void> {
    return this.serialize(() => this.writeChallengeUnlocked(challenge));
  }

  private async writeChallengeUnlocked(challenge: PolicyChallenge): Promise<void> {
    const { challenge: root } = this.roots();
    const validated = validatePolicyChallenge(challenge);
    const serialized = serializePolicyDocument(validated);
    if (
      !this.options.rateLimiter.allow(
        validated.consumerInstanceId,
        this.options.now(),
      )
    ) {
      return storeError('RATE_LIMITED', 'challenge rate limit exceeded for this consumer instance');
    }
    await this.assertCapacity(root);
    await writeFileAtomically(documentPath(root, validated.challengeId), serialized, {
      mode: this.options.challengeDocumentMode,
      replace: false,
    });
  }

  async readChallenge(challengeId: string): Promise<PolicyChallenge> {
    const { challenge: root } = this.roots();
    const raw = await this.readBounded(documentPath(root, challengeId));
    return parsePolicyChallenge(raw);
  }

  async listChallenges(): Promise<PolicyChallenge[]> {
    const { challenge: root } = this.roots();
    const entries = await readdir(root, { withFileTypes: true });
    const challenges: PolicyChallenge[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (!SAFE_DOCUMENT.test(entry.name) || entry.name.includes('..')) {
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) {
        continue;
      }
      try {
        const challenge = parsePolicyChallenge(
          await this.readBounded(join(root, entry.name)),
        );
        if (
          entry.name !== `${challenge.challengeId}.json` ||
          seen.has(challenge.challengeId)
        ) {
          continue;
        }
        seen.add(challenge.challengeId);
        challenges.push(challenge);
      } catch {
        // Any per-entry parse/read failure is skipped so one hostile file
        // cannot abort the whole listing.
        continue;
      }
    }
    return challenges.sort(
      (left, right) =>
        Date.parse(left.issuedAt) - Date.parse(right.issuedAt) ||
        left.challengeId.localeCompare(right.challengeId),
    );
  }

  async removeChallenge(challengeId: string): Promise<void> {
    const { challenge: root } = this.roots();
    const target = documentPath(root, challengeId);
    if (!(await assertSafeTarget(target))) {
      return;
    }
    await unlink(target);
  }

  writeAttestation(attestation: PolicyAttestation): Promise<void> {
    return this.serialize(() => this.writeAttestationUnlocked(attestation));
  }

  private async writeAttestationUnlocked(attestation: PolicyAttestation): Promise<void> {
    const { attestation: root } = this.roots();
    const validated = validatePolicyAttestation(attestation);
    const serialized = serializePolicyDocument(validated);
    try {
      await this.assertCapacity(root);
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'BOUND_EXCEEDED') {
        throw error;
      }
      await this.cleanupExpiredUnlocked(new Date(this.options.now()));
      await this.assertCapacity(root);
    }
    await writeFileAtomically(documentPath(root, validated.attestationId), serialized, {
      mode: this.options.attestationDocumentMode,
      replace: true,
    });
  }

  async readAttestation(attestationId: string): Promise<PolicyAttestation> {
    const { attestation: root } = this.roots();
    const raw = await this.readBounded(documentPath(root, attestationId));
    return parsePolicyAttestation(raw);
  }

  async listAttestations(): Promise<PolicyAttestation[]> {
    const { attestation: root } = this.roots();
    const attestations = await this.listDocuments(root, parsePolicyAttestation);
    return attestations.sort(
      (left, right) => left.sequence - right.sequence,
    );
  }

  /**
   * List only safe, readable, regular documents. A hostile entry (symlink,
   * oversized/malformed document, non-regular entry or traversal name) is
   * skipped per entry so one bad file cannot disable the whole listing.
   */
  private async listDocuments<T>(
    root: string,
    parse: (raw: string) => T,
  ): Promise<T[]> {
    const entries = await readdir(root, { withFileTypes: true });
    const documents: T[] = [];
    for (const entry of entries) {
      if (!SAFE_DOCUMENT.test(entry.name) || entry.name.includes('..')) {
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) {
        continue;
      }
      try {
        documents.push(parse(await this.readBounded(join(root, entry.name))));
      } catch {
        // Any per-entry parse/read failure is skipped so one hostile file
        // cannot abort the whole listing.
        continue;
      }
    }
    return documents;
  }

  /**
   * Remove expired documents and stale invalid/oversized/non-regular entries.
   * Symlinks are never followed. Cleanup validates a document with the
   * challenge/attestation parser before trusting `expiresAt`, uses the older
   * of mtime/ctime for the orphan age, and reclaims far-future documents after
   * the same age. Each pass is capped by `maxCleanupEntries`.
   */
  cleanupExpired(now: Date = new Date()): Promise<number> {
    return this.serialize(() => this.cleanupExpiredUnlocked(now));
  }

  private async cleanupExpiredUnlocked(now: Date): Promise<number> {
    const roots = this.roots();
    const nowMs = now.getTime();
    let removed = 0;
    let budget = this.options.maxCleanupEntries;
    const rootsWithParsers: ReadonlyArray<{
      readonly root: string;
      readonly parse: (raw: string) => { readonly expiresAt: string };
    }> = [
      { root: roots.challenge, parse: parsePolicyChallenge },
      { root: roots.attestation, parse: parsePolicyAttestation },
    ];
    for (const { root, parse } of rootsWithParsers) {
      if (budget <= 0) {
        break;
      }
      let removedHere = false;
      const entries = await readdir(root, { withFileTypes: true });
      for (const entry of entries) {
        if (budget <= 0) {
          break;
        }
        budget -= 1;
        const path = join(root, entry.name);
        if (entry.isSymbolicLink()) {
          const info = await lstatOrNull(path);
          if (
            info !== null &&
            isOlderThan(info, nowMs, this.options.orphanMaxAgeMs) &&
            (await removeAgedEntry(path, false))
          ) {
            removed += 1;
            removedHere = true;
          }
          continue;
        }
        if (entry.isDirectory()) {
          const info = await lstatOrNull(path);
          if (
            info !== null &&
            isOlderThan(info, nowMs, this.options.orphanMaxAgeMs) &&
            (await removeAgedEntry(path, true))
          ) {
            removed += 1;
            removedHere = true;
          }
          continue;
        }
        if (!entry.isFile()) {
          const info = await lstatOrNull(path);
          if (
            info !== null &&
            isOlderThan(info, nowMs, this.options.orphanMaxAgeMs) &&
            (await removeAgedEntry(path, false))
          ) {
            removed += 1;
            removedHere = true;
          }
          continue;
        }
        const isDocument = SAFE_DOCUMENT.test(entry.name) && !entry.name.includes('..');
        let expiresAtMs: number | null = null;
        if (isDocument) {
          try {
            expiresAtMs = Date.parse(parse(await this.readBounded(path)).expiresAt);
          } catch {
            expiresAtMs = null;
          }
        }
        if (expiresAtMs !== null && Number.isFinite(expiresAtMs)) {
          if (expiresAtMs <= nowMs) {
            if (await removeAgedEntry(path, false)) {
              removed += 1;
              removedHere = true;
            }
            continue;
          }
          if (expiresAtMs > nowMs + this.options.maxDocumentRetentionMs) {
            const info = await lstatOrNull(path);
            if (
              info !== null &&
              isOlderThan(info, nowMs, this.options.orphanMaxAgeMs) &&
              (await removeAgedEntry(path, false))
            ) {
              removed += 1;
              removedHere = true;
            }
            continue;
          }
          continue;
        }
        const info = await lstatOrNull(path);
        if (
          info !== null &&
          isOlderThan(info, nowMs, this.options.orphanMaxAgeMs) &&
          (await removeAgedEntry(path, false))
        ) {
          removed += 1;
          removedHere = true;
        }
      }
      if (removedHere) {
        await syncDirectory(root);
      }
    }
    return removed;
  }
}
