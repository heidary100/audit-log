import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PolicyAttestationAccessError,
  assertPolicyAttestationAccess,
  type PolicyAttestationAccessFilesystem,
} from './policy-attestation-access.js';
import {
  buildPolicyAttestationConsumerConfig,
  buildPolicyAttestationVerifierConfig,
  type PolicyAttestationConsumerConfig,
  type PolicyAttestationVerifierConfig,
} from './policy-attestation-runtime-config.js';

const root = '/tmp/opencode/policy-access';
const challengeDirectory = join(root, 'challenges');
const attestationDirectory = join(root, 'attestations');
const keyringParent = join(root, 'keys');
const publicKeyringPath = join(keyringParent, 'keyring.json');
const consumerStatePath = join(root, 'consumer', 'state.json');
const consumerStateParent = join(root, 'consumer');
const verifierParent = join(root, 'verifier');
const privateKeyPath = join(verifierParent, 'private.pem');
const verifierSequencePath = join(verifierParent, 'sequence.json');
const verifierLockPath = join(verifierParent, 'verifier.lock');
const repositoryRoot = '/tmp/opencode/policy-access-repository';

const VERIFIER_UID = 2001;
const CONSUMER_UID = 2000;

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  POLICY_ATTESTATION_SAME_UID: 'true',
  POLICY_ATTESTATION_ENVIRONMENT: 'test',
  POLICY_ATTESTATION_BROKER_CLUSTER: 'rabbit@test',
  POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: 'a'.repeat(64),
  POLICY_ATTESTATION_CHALLENGE_DIR: challengeDirectory,
  POLICY_ATTESTATION_ATTESTATION_DIR: attestationDirectory,
  POLICY_ATTESTATION_CHALLENGE_DIR_MODE: '2770',
  POLICY_ATTESTATION_ATTESTATION_DIR_MODE: '2750',
  POLICY_ATTESTATION_CHALLENGE_DOCUMENT_MODE: '0640',
  POLICY_ATTESTATION_ATTESTATION_DOCUMENT_MODE: '0640',
  POLICY_ATTESTATION_KEYRING_FILE: publicKeyringPath,
  POLICY_ATTESTATION_CONSUMER_STATE_FILE: consumerStatePath,
  POLICY_ATTESTATION_PRIVATE_KEY_FILE: privateKeyPath,
  POLICY_ATTESTATION_SEQUENCE_FILE: verifierSequencePath,
  POLICY_ATTESTATION_LOCK_FILE: verifierLockPath,
  POLICY_ATTESTATION_KEY_ID: 'key-1',
  POLICY_ATTESTATION_MANAGEMENT_URL: 'http://127.0.0.1:15672',
  POLICY_ATTESTATION_MANAGEMENT_USER: 'policy-probe',
  POLICY_ATTESTATION_MANAGEMENT_PASSWORD: 'probe-password',
};

const identity = {
  isolation: 'distinct-uid' as const,
  sameUid: false,
  verifierUid: VERIFIER_UID,
  consumerUid: CONSUMER_UID,
};

function consumerConfig(
  overrides: Partial<PolicyAttestationConsumerConfig> = {},
): PolicyAttestationConsumerConfig {
  return {
    ...buildPolicyAttestationConsumerConfig(baseEnv, { repositoryRoot }),
    identity,
    ...overrides,
  };
}

function verifierConfig(
  overrides: Partial<PolicyAttestationVerifierConfig> = {},
): PolicyAttestationVerifierConfig {
  return {
    ...buildPolicyAttestationVerifierConfig(baseEnv, { repositoryRoot }),
    identity,
    ...overrides,
  };
}

interface FakeEntry {
  readonly kind: 'dir' | 'file' | 'symlink' | 'other';
  readonly mode: number;
  readonly uid: number;
  readonly real?: string;
}

class FakeFilesystem implements PolicyAttestationAccessFilesystem {
  readonly entries = new Map<string, FakeEntry>();

  add(path: string, entry: FakeEntry): this {
    this.entries.set(path, entry);
    return this;
  }

  async lstat(path: string): Promise<Stats> {
    const entry = this.entries.get(path);
    if (entry === undefined) {
      const error = new Error('ENOENT') as NodeJS.ErrnoException;
      error.code = 'ENOENT';
      throw error;
    }
    return {
      mode: entry.mode,
      uid: entry.uid,
      isDirectory: () => entry.kind === 'dir',
      isFile: () => entry.kind === 'file',
      isSymbolicLink: () => entry.kind === 'symlink',
    } as unknown as Stats;
  }

  async realpath(path: string): Promise<string> {
    return this.entries.get(path)?.real ?? path;
  }
}

function validFilesystem(): FakeFilesystem {
  return new FakeFilesystem()
    .add(challengeDirectory, { kind: 'dir', mode: 0o2770, uid: CONSUMER_UID })
    .add(attestationDirectory, { kind: 'dir', mode: 0o2750, uid: VERIFIER_UID })
    .add(keyringParent, { kind: 'dir', mode: 0o755, uid: 0 })
    .add(publicKeyringPath, { kind: 'file', mode: 0o644, uid: 0 })
    .add(consumerStateParent, { kind: 'dir', mode: 0o700, uid: CONSUMER_UID })
    .add(verifierParent, { kind: 'dir', mode: 0o700, uid: VERIFIER_UID })
    .add(privateKeyPath, { kind: 'file', mode: 0o600, uid: VERIFIER_UID });
}

async function expectAccessCode(
  operation: () => Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await operation();
  } catch (error) {
    expect(error).toBeInstanceOf(PolicyAttestationAccessError);
    expect((error as PolicyAttestationAccessError).code).toBe(code);
    return;
  }
  throw new Error('expected a PolicyAttestationAccessError');
}

describe('access contract', () => {
  it('accepts a distinct-uid consumer and verifier contract', async () => {
    const filesystem = validFilesystem();
    await expect(
      assertPolicyAttestationAccess(consumerConfig(), filesystem),
    ).resolves.toBeUndefined();
    await expect(
      assertPolicyAttestationAccess(verifierConfig(), filesystem),
    ).resolves.toBeUndefined();
  });

  it('accepts an operator/root-owned read-only keyring parent and file in distinct-uid mode', async () => {
    const filesystem = validFilesystem()
      .add(keyringParent, { kind: 'dir', mode: 0o750, uid: 0 })
      .add(publicKeyringPath, { kind: 'file', mode: 0o640, uid: 0 });
    await expect(
      assertPolicyAttestationAccess(consumerConfig(), filesystem),
    ).resolves.toBeUndefined();
  });

  it('rejects consumer- or verifier-owned keyring parent/file and owner-only modes in distinct-uid mode', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(keyringParent, { kind: 'dir', mode: 0o755, uid: CONSUMER_UID }),
        ),
      'DIRECTORY_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(publicKeyringPath, { kind: 'file', mode: 0o640, uid: CONSUMER_UID }),
        ),
      'FILE_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(publicKeyringPath, { kind: 'file', mode: 0o640, uid: VERIFIER_UID }),
        ),
      'FILE_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(publicKeyringPath, { kind: 'file', mode: 0o600, uid: 0 }),
        ),
      'FILE_MODE',
    );
  });

  it('refuses the same-uid development mode in production', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig({
            nodeEnv: 'production',
            identity: {
              isolation: 'same-uid-development',
              sameUid: true,
              verifierUid: CONSUMER_UID,
              consumerUid: CONSUMER_UID,
            },
          }),
          validFilesystem(),
        ),
      'SAME_UID_PRODUCTION',
    );
  });

  it('rejects a missing, symlinked, non-directory or symlinked-path challenge directory', async () => {
    await expectAccessCode(
      () => assertPolicyAttestationAccess(consumerConfig(), new FakeFilesystem()),
      'DIRECTORY_MISSING',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(challengeDirectory, {
            kind: 'symlink',
            mode: 0o2770,
            uid: CONSUMER_UID,
          }),
        ),
      'DIRECTORY_SYMLINK',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(challengeDirectory, {
            kind: 'file',
            mode: 0o2770,
            uid: CONSUMER_UID,
          }),
        ),
      'DIRECTORY_NOT_A_DIRECTORY',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(challengeDirectory, {
            kind: 'dir',
            mode: 0o2770,
            uid: CONSUMER_UID,
            real: '/tmp/opencode/policy-access/real-challenges',
          }),
        ),
      'DIRECTORY_PATH_SYMLINK',
    );
  });

  it('rejects a wrong challenge directory mode or owner', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(challengeDirectory, {
            kind: 'dir',
            mode: 0o700,
            uid: CONSUMER_UID,
          }),
        ),
      'DIRECTORY_MODE',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(challengeDirectory, {
            kind: 'dir',
            mode: 0o2770,
            uid: 999,
          }),
        ),
      'DIRECTORY_OWNER',
    );
  });

  it('rejects a wrong attestation directory mode or owner', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(attestationDirectory, {
            kind: 'dir',
            mode: 0o2750,
            uid: 999,
          }),
        ),
      'DIRECTORY_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(attestationDirectory, {
            kind: 'dir',
            mode: 0o2770,
            uid: VERIFIER_UID,
          }),
        ),
      'DIRECTORY_MODE',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(attestationDirectory, {
            kind: 'file',
            mode: 0o2750,
            uid: VERIFIER_UID,
          }),
        ),
      'DIRECTORY_NOT_A_DIRECTORY',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(attestationDirectory, {
            kind: 'symlink',
            mode: 0o2750,
            uid: VERIFIER_UID,
          }),
        ),
      'DIRECTORY_SYMLINK',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(attestationDirectory, {
            kind: 'dir',
            mode: 0o2750,
            uid: VERIFIER_UID,
            real: '/tmp/opencode/policy-access/real-attestations',
          }),
        ),
      'DIRECTORY_PATH_SYMLINK',
    );
  });

  it('rejects an unsafe public keyring parent', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(keyringParent, {
            kind: 'dir',
            mode: 0o777,
            uid: 0,
          }),
        ),
      'DIRECTORY_MODE',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(keyringParent, {
            kind: 'dir',
            mode: 0o700,
            uid: 555,
          }),
        ),
      'DIRECTORY_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(keyringParent, {
            kind: 'symlink',
            mode: 0o755,
            uid: 0,
          }),
        ),
      'DIRECTORY_SYMLINK',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(keyringParent, {
            kind: 'file',
            mode: 0o755,
            uid: 0,
          }),
        ),
      'DIRECTORY_NOT_A_DIRECTORY',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(keyringParent, {
            kind: 'dir',
            mode: 0o755,
            uid: 0,
            real: '/tmp/opencode/policy-access/real-keys',
          }),
        ),
      'DIRECTORY_PATH_SYMLINK',
    );
    const missing = validFilesystem();
    missing.entries.delete(keyringParent);
    await expectAccessCode(
      () => assertPolicyAttestationAccess(consumerConfig(), missing),
      'DIRECTORY_MISSING',
    );
  });

  it('rejects an unsafe public keyring file', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(publicKeyringPath, {
            kind: 'file',
            mode: 0o666,
            uid: 0,
          }),
        ),
      'FILE_MODE',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(publicKeyringPath, {
            kind: 'file',
            mode: 0o644,
            uid: 555,
          }),
        ),
      'FILE_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(publicKeyringPath, {
            kind: 'symlink',
            mode: 0o644,
            uid: 0,
          }),
        ),
      'FILE_SYMLINK',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(publicKeyringPath, {
            kind: 'other',
            mode: 0o644,
            uid: 0,
          }),
        ),
      'FILE_NOT_A_FILE',
    );
    const missing = validFilesystem();
    missing.entries.delete(publicKeyringPath);
    await expectAccessCode(
      () => assertPolicyAttestationAccess(consumerConfig(), missing),
      'FILE_MISSING',
    );
  });

  it('rejects an unsafe consumer acceptance state parent', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(consumerStateParent, {
            kind: 'dir',
            mode: 0o750,
            uid: CONSUMER_UID,
          }),
        ),
      'DIRECTORY_MODE',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          consumerConfig(),
          validFilesystem().add(consumerStateParent, {
            kind: 'dir',
            mode: 0o700,
            uid: 555,
          }),
        ),
      'DIRECTORY_OWNER',
    );
    const missing = validFilesystem();
    missing.entries.delete(consumerStateParent);
    await expectAccessCode(
      () => assertPolicyAttestationAccess(consumerConfig(), missing),
      'DIRECTORY_MISSING',
    );
  });

  it('rejects an unsafe verifier private key contract', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig(),
          validFilesystem().add(verifierParent, {
            kind: 'dir',
            mode: 0o750,
            uid: VERIFIER_UID,
          }),
        ),
      'DIRECTORY_MODE',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig(),
          validFilesystem().add(verifierParent, {
            kind: 'dir',
            mode: 0o700,
            uid: 999,
          }),
        ),
      'DIRECTORY_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig(),
          validFilesystem().add(privateKeyPath, {
            kind: 'file',
            mode: 0o644,
            uid: VERIFIER_UID,
          }),
        ),
      'FILE_MODE',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig(),
          validFilesystem().add(privateKeyPath, {
            kind: 'file',
            mode: 0o600,
            uid: 999,
          }),
        ),
      'FILE_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig(),
          validFilesystem().add(privateKeyPath, {
            kind: 'symlink',
            mode: 0o600,
            uid: VERIFIER_UID,
          }),
        ),
      'FILE_SYMLINK',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig(),
          validFilesystem().add(privateKeyPath, {
            kind: 'other',
            mode: 0o600,
            uid: VERIFIER_UID,
          }),
        ),
      'FILE_NOT_A_FILE',
    );
    const missing = validFilesystem();
    missing.entries.delete(privateKeyPath);
    await expectAccessCode(
      () => assertPolicyAttestationAccess(verifierConfig(), missing),
      'FILE_MISSING',
    );
  });

  it('rejects an unsafe verifier sequence or lock parent', async () => {
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig({
            verifierSequencePath: join(root, 'other', 'sequence.json'),
          }),
          validFilesystem(),
        ),
      'DIRECTORY_MISSING',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          verifierConfig({
            verifierLockPath: join(root, 'other', 'verifier.lock'),
          }),
          validFilesystem(),
        ),
      'DIRECTORY_MISSING',
    );
  });

  it('rethrows an unexpected filesystem error instead of treating it as missing', async () => {
    const filesystem: PolicyAttestationAccessFilesystem = {
      lstat: async () => {
        const error = new Error('EACCES') as NodeJS.ErrnoException;
        error.code = 'EACCES';
        throw error;
      },
      realpath: async (path) => path,
    };
    await expect(
      assertPolicyAttestationAccess(consumerConfig(), filesystem),
    ).rejects.toThrow(/EACCES/);
  });
});

describe('access contract with the real filesystem', () => {
  const directories: string[] = [];

  function tempRoot(): string {
    const path = mkdtempSync(join(tmpdir(), 'policy-access-real-'));
    directories.push(path);
    return path;
  }

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('validates real directory and file modes', async () => {
    const base = tempRoot();
    const challenge = join(base, 'challenges');
    const attestation = join(base, 'attestations');
    const keys = join(base, 'keys');
    const verifier = join(base, 'verifier');
    const consumer = join(base, 'consumer');
    mkdirSync(challenge, { mode: 0o2770 });
    chmodSync(challenge, 0o2770);
    mkdirSync(attestation, { mode: 0o2750 });
    chmodSync(attestation, 0o2750);
    mkdirSync(keys, { mode: 0o755 });
    chmodSync(keys, 0o755);
    writeFileSync(join(keys, 'keyring.json'), '{}', { mode: 0o644 });
    chmodSync(join(keys, 'keyring.json'), 0o644);
    mkdirSync(verifier, { mode: 0o700 });
    chmodSync(verifier, 0o700);
    writeFileSync(join(verifier, 'private.pem'), 'key', { mode: 0o600 });
    chmodSync(join(verifier, 'private.pem'), 0o600);
    mkdirSync(consumer, { mode: 0o700 });
    chmodSync(consumer, 0o700);

    const localEnv: NodeJS.ProcessEnv = {
      ...baseEnv,
      POLICY_ATTESTATION_CHALLENGE_DIR_MODE: '2770',
      POLICY_ATTESTATION_ATTESTATION_DIR_MODE: '2750',
      POLICY_ATTESTATION_CHALLENGE_DIR: challenge,
      POLICY_ATTESTATION_ATTESTATION_DIR: attestation,
      POLICY_ATTESTATION_KEYRING_FILE: join(keys, 'keyring.json'),
      POLICY_ATTESTATION_CONSUMER_STATE_FILE: join(consumer, 'state.json'),
      POLICY_ATTESTATION_PRIVATE_KEY_FILE: join(verifier, 'private.pem'),
      POLICY_ATTESTATION_SEQUENCE_FILE: join(verifier, 'sequence.json'),
      POLICY_ATTESTATION_LOCK_FILE: join(verifier, 'verifier.lock'),
    };
    const uid = process.getuid?.() ?? 0;
    const sameUidIdentity = {
      isolation: 'same-uid-development' as const,
      sameUid: true,
      verifierUid: uid,
      consumerUid: uid,
    };
    const repositoryRootValue = join(base, 'repository');
    const consumerConfigValue: PolicyAttestationConsumerConfig = {
      ...buildPolicyAttestationConsumerConfig(localEnv, {
        repositoryRoot: repositoryRootValue,
      }),
      identity: sameUidIdentity,
    };
    const verifierConfigValue: PolicyAttestationVerifierConfig = {
      ...buildPolicyAttestationVerifierConfig(localEnv, {
        repositoryRoot: repositoryRootValue,
      }),
      identity: sameUidIdentity,
    };
    await expect(
      assertPolicyAttestationAccess(consumerConfigValue),
    ).resolves.toBeUndefined();
    await expect(
      assertPolicyAttestationAccess(verifierConfigValue),
    ).resolves.toBeUndefined();

    chmodSync(challenge, 0o700);
    await expectAccessCode(
      () => assertPolicyAttestationAccess(consumerConfigValue),
      'DIRECTORY_MODE',
    );
  });

  it('allows root-owned and rejects unrelated keyring owners in same-uid development mode', async () => {
    const sameUidConfig: PolicyAttestationConsumerConfig = {
      ...consumerConfig(),
      identity: {
        isolation: 'same-uid-development',
        sameUid: true,
        verifierUid: CONSUMER_UID,
        consumerUid: CONSUMER_UID,
      },
    };
    const sameUidValidFs = () =>
      validFilesystem().add(attestationDirectory, {
        kind: 'dir',
        mode: 0o2750,
        uid: CONSUMER_UID,
      });
    await expect(
      assertPolicyAttestationAccess(sameUidConfig, sameUidValidFs()),
    ).resolves.toBeUndefined();

    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          sameUidConfig,
          sameUidValidFs().add(keyringParent, {
            kind: 'dir',
            mode: 0o755,
            uid: 999,
          }),
        ),
      'DIRECTORY_OWNER',
    );
    await expectAccessCode(
      () =>
        assertPolicyAttestationAccess(
          sameUidConfig,
          sameUidValidFs().add(publicKeyringPath, {
            kind: 'file',
            mode: 0o640,
            uid: 999,
          }),
        ),
      'FILE_OWNER',
    );
  });
});
