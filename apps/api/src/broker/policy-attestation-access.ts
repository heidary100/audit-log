import type { Stats } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type {
  PolicyAttestationConsumerConfig,
  PolicyAttestationVerifierConfig,
} from './policy-attestation-runtime-config.js';

/**
 * Phase 2 OS access contract validation.
 *
 * The challenge directory is consumer-owned and shared with the transport
 * group; the attestation directory is verifier-owned and group-readable only.
 * Verifier-only key/sequence/lock parents and the consumer-only acceptance
 * state parent are private `0700` directories. The public keyring may be
 * operator/root-owned but must not be group/world writable. A mismatch fails
 * closed; the same-uid development mode is explicitly labelled and refused in
 * production.
 */

export type PolicyAttestationAccessErrorCode =
  | 'SAME_UID_PRODUCTION'
  | 'DIRECTORY_MISSING'
  | 'DIRECTORY_NOT_A_DIRECTORY'
  | 'DIRECTORY_SYMLINK'
  | 'DIRECTORY_PATH_SYMLINK'
  | 'DIRECTORY_MODE'
  | 'DIRECTORY_OWNER'
  | 'FILE_MISSING'
  | 'FILE_NOT_A_FILE'
  | 'FILE_SYMLINK'
  | 'FILE_MODE'
  | 'FILE_OWNER';

export class PolicyAttestationAccessError extends Error {
  readonly code: PolicyAttestationAccessErrorCode;

  constructor(code: PolicyAttestationAccessErrorCode, message: string) {
    super(message);
    this.name = 'PolicyAttestationAccessError';
    this.code = code;
  }
}

function accessError(
  code: PolicyAttestationAccessErrorCode,
  message: string,
): never {
  throw new PolicyAttestationAccessError(code, message);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

/** Filesystem seam so the ownership/mode contract is unit-testable. */
export interface PolicyAttestationAccessFilesystem {
  lstat(path: string): Promise<Stats>;
  realpath(path: string): Promise<string>;
}

const DEFAULT_FILESYSTEM: PolicyAttestationAccessFilesystem = {
  lstat: (path) => lstat(path),
  realpath: (path) => realpath(path),
};

async function lstatOrNull(
  filesystem: PolicyAttestationAccessFilesystem,
  path: string,
): Promise<Stats | null> {
  try {
    return await filesystem.lstat(path);
  } catch (error) {
    if (isErrno(error, 'ENOENT')) {
      return null;
    }
    throw error;
  }
}

function formatMode(mode: number): string {
  return mode.toString(8).padStart(4, '0');
}

async function assertDirectory(
  filesystem: PolicyAttestationAccessFilesystem,
  path: string,
  expectedMode: number,
  expectedUid: number,
  label: string,
): Promise<Stats> {
  const info = await lstatOrNull(filesystem, path);
  if (info === null) {
    return accessError('DIRECTORY_MISSING', `${label} is missing`);
  }
  if (info.isSymbolicLink()) {
    return accessError('DIRECTORY_SYMLINK', `${label} must not be a symbolic link`);
  }
  if (!info.isDirectory()) {
    return accessError('DIRECTORY_NOT_A_DIRECTORY', `${label} must be a directory`);
  }
  if ((await filesystem.realpath(path)) !== resolve(path)) {
    return accessError(
      'DIRECTORY_PATH_SYMLINK',
      `${label} resolves through a symbolic link`,
    );
  }
  if ((info.mode & 0o7777) !== expectedMode) {
    return accessError(
      'DIRECTORY_MODE',
      `${label} must have mode ${formatMode(expectedMode)}`,
    );
  }
  if (info.uid !== expectedUid) {
    return accessError(
      'DIRECTORY_OWNER',
      `${label} owner does not match the configured identity`,
    );
  }
  return info;
}

async function assertRegularFile(
  filesystem: PolicyAttestationAccessFilesystem,
  path: string,
  allowedModes: readonly number[],
  label: string,
): Promise<Stats> {
  const info = await lstatOrNull(filesystem, path);
  if (info === null) {
    return accessError('FILE_MISSING', `${label} is missing`);
  }
  if (info.isSymbolicLink()) {
    return accessError('FILE_SYMLINK', `${label} must not be a symbolic link`);
  }
  if (!info.isFile()) {
    return accessError('FILE_NOT_A_FILE', `${label} must be a regular file`);
  }
  if (!allowedModes.includes(info.mode & 0o777)) {
    return accessError(
      'FILE_MODE',
      `${label} must have one of the exact modes ${allowedModes
        .map((mode) => formatMode(mode))
        .join(', ')}`,
    );
  }
  return info;
}

/** The keyring parent is root-owned (or same-uid in dev) and read-only for the consumer. */
async function assertKeyringParent(
  filesystem: PolicyAttestationAccessFilesystem,
  path: string,
  consumerUid: number,
  sameUid: boolean,
): Promise<void> {
  const info = await lstatOrNull(filesystem, path);
  if (info === null) {
    return accessError('DIRECTORY_MISSING', 'public keyring parent is missing');
  }
  if (info.isSymbolicLink()) {
    return accessError(
      'DIRECTORY_SYMLINK',
      'public keyring parent must not be a symbolic link',
    );
  }
  if (!info.isDirectory()) {
    return accessError(
      'DIRECTORY_NOT_A_DIRECTORY',
      'public keyring parent must be a directory',
    );
  }
  if ((await filesystem.realpath(path)) !== resolve(path)) {
    return accessError(
      'DIRECTORY_PATH_SYMLINK',
      'public keyring parent resolves through a symbolic link',
    );
  }
  if ((info.mode & 0o022) !== 0) {
    return accessError(
      'DIRECTORY_MODE',
      'public keyring parent must not be group or world writable',
    );
  }
  const ownerAllowed = sameUid ? info.uid === consumerUid || info.uid === 0 : info.uid === 0;
  if (!ownerAllowed) {
    return accessError(
      'DIRECTORY_OWNER',
      'public keyring parent owner does not match the configured identity',
    );
  }
}

/**
 * Validate the required ownership and mode contract before a verifier or
 * consumer uses the transport, key material or acceptance state.
 */
export async function assertPolicyAttestationAccess(
  config: PolicyAttestationConsumerConfig | PolicyAttestationVerifierConfig,
  filesystem: PolicyAttestationAccessFilesystem = DEFAULT_FILESYSTEM,
): Promise<void> {
  if (config.nodeEnv === 'production' && config.identity.sameUid) {
    return accessError(
      'SAME_UID_PRODUCTION',
      'same-uid development mode is not an OS boundary and is refused in production',
    );
  }

  await assertDirectory(
    filesystem,
    config.challengeDirectory,
    config.challengeDirectoryMode,
    config.identity.consumerUid,
    'challenge directory',
  );
  await assertDirectory(
    filesystem,
    config.attestationDirectory,
    config.attestationDirectoryMode,
    config.identity.verifierUid,
    'attestation directory',
  );

  await assertKeyringParent(
    filesystem,
    dirname(config.publicKeyringPath),
    config.identity.consumerUid,
    config.identity.sameUid,
  );
  const allowedKeyringModes = config.identity.sameUid
    ? [0o400, 0o440, 0o444, 0o600, 0o640, 0o644]
    : [0o440, 0o444, 0o640, 0o644];
  const keyring = await assertRegularFile(
    filesystem,
    config.publicKeyringPath,
    allowedKeyringModes,
    'public keyring',
  );
  const keyringOwnerAllowed = config.identity.sameUid
    ? keyring.uid === config.identity.consumerUid || keyring.uid === 0
    : keyring.uid === 0;
  if (!keyringOwnerAllowed) {
    return accessError(
      'FILE_OWNER',
      'public keyring owner does not match the configured identity',
    );
  }

  if (config.role === 'verifier') {
    await assertDirectory(
      filesystem,
      dirname(config.privateKeyPath),
      0o700,
      config.identity.verifierUid,
      'private key parent',
    );
    const privateKey = await assertRegularFile(
      filesystem,
      config.privateKeyPath,
      [0o400, 0o600],
      'private key',
    );
    if (privateKey.uid !== config.identity.verifierUid) {
      return accessError(
        'FILE_OWNER',
        'private key owner does not match the verifier identity',
      );
    }
    await assertDirectory(
      filesystem,
      dirname(config.verifierSequencePath),
      0o700,
      config.identity.verifierUid,
      'verifier sequence parent',
    );
    await assertDirectory(
      filesystem,
      dirname(config.verifierLockPath),
      0o700,
      config.identity.verifierUid,
      'verifier lock parent',
    );
    return;
  }

  await assertDirectory(
    filesystem,
    dirname(config.consumerStatePath),
    0o700,
    config.identity.consumerUid,
    'consumer acceptance state parent',
  );
}
