import { isAbsolute, relative, resolve } from 'node:path';
import type { BrokerCredentials } from './credentials.js';
import type { PolicyOperatorConfig } from './policy-config.js';
import {
  resolvePolicyAttestationTiming,
  type PolicyAttestationTiming,
  type PolicyBinding,
} from './policy-attestation.js';
import type {
  PolicyDirectoryMode,
  PolicyDocumentMode,
} from './policy-challenge-store.js';

/**
 * Phase 2 policy-attestation runtime configuration.
 *
 * The verifier and consumer have deliberately separate configuration surfaces.
 * Everything is prefixed `POLICY_ATTESTATION_` except the standard `NODE_ENV`.
 * The consumer builder never reads a private key, verifier sequence/lock path
 * or management credential. Errors name environment keys only; values are
 * never echoed.
 */

export const POLICY_ATTESTATION_PREFIX = 'POLICY_ATTESTATION_';

/** Operator/verifier-only keys removed from the consumer runtime environment. */
export const POLICY_ATTESTATION_OPERATOR_ONLY_KEYS = [
  'POLICY_ATTESTATION_PRIVATE_KEY_FILE',
  'POLICY_ATTESTATION_SEQUENCE_FILE',
  'POLICY_ATTESTATION_LOCK_FILE',
  'POLICY_ATTESTATION_MANAGEMENT_URL',
  'POLICY_ATTESTATION_MANAGEMENT_USER',
  'POLICY_ATTESTATION_MANAGEMENT_PASSWORD',
  'POLICY_ATTESTATION_AUDIT_FILE',
] as const;

export type PolicyAttestationNodeEnv = 'development' | 'test' | 'production';

export type PolicyAttestationIsolation =
  | 'distinct-uid'
  | 'same-uid-development';

export interface PolicyAttestationRuntimeIdentity {
  readonly isolation: PolicyAttestationIsolation;
  readonly sameUid: boolean;
  readonly verifierUid: number;
  readonly consumerUid: number;
}

export interface PolicyAttestationSharedConfig {
  readonly nodeEnv: PolicyAttestationNodeEnv;
  readonly identity: PolicyAttestationRuntimeIdentity;
  readonly challengeDirectory: string;
  readonly attestationDirectory: string;
  readonly challengeDirectoryMode: PolicyDirectoryMode;
  readonly attestationDirectoryMode: PolicyDirectoryMode;
  readonly challengeDocumentMode: PolicyDocumentMode;
  readonly attestationDocumentMode: PolicyDocumentMode;
  readonly publicKeyringPath: string;
  readonly expected: PolicyBinding;
  readonly timing: PolicyAttestationTiming;
}

export interface PolicyAttestationConsumerConfig extends PolicyAttestationSharedConfig {
  readonly role: 'consumer';
  readonly consumerStatePath: string;
  readonly replicaId: string;
}

export interface PolicyAttestationVerifierConfig extends PolicyAttestationSharedConfig {
  readonly role: 'verifier';
  readonly privateKeyPath: string;
  readonly verifierSequencePath: string;
  readonly verifierLockPath: string;
  readonly auditFilePath: string | undefined;
  readonly keyId: string;
  readonly probe: PolicyOperatorConfig;
  readonly healthHost: '127.0.0.1';
  readonly healthPort: number;
}

export interface PolicyAttestationConfigOptions {
  readonly repositoryRoot: string;
}

const NODE_ENVS: readonly PolicyAttestationNodeEnv[] = [
  'development',
  'test',
  'production',
];

const CHALLENGE_DIRECTORY_MODES: readonly PolicyDirectoryMode[] = [0o700, 0o2770];
const ATTESTATION_DIRECTORY_MODES: readonly PolicyDirectoryMode[] = [0o700, 0o2750];
const CHALLENGE_DOCUMENT_MODES: readonly PolicyDocumentMode[] = [0o600, 0o640];
const ATTESTATION_DOCUMENT_MODES: readonly PolicyDocumentMode[] = [
  0o600, 0o640, 0o644,
];
const FINGERPRINT = /^[a-f0-9]{64}$/i;
const DEFAULT_REPLICA_ID = 'audit-consumer';
const DEFAULT_HEALTH_PORT = 3102;

function invalid(key: string, message: string): never {
  throw new Error(`Invalid environment: ${key} ${message}`);
}

function requireString(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') {
    return invalid(key, 'is required');
  }
  return value;
}

function optionalString(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: string,
): string {
  const value = env[key];
  return value === undefined || value === '' ? defaultValue : value;
}

function parseNodeEnv(env: NodeJS.ProcessEnv): PolicyAttestationNodeEnv {
  const raw = env['NODE_ENV'];
  if (raw === undefined || !(NODE_ENVS as readonly string[]).includes(raw)) {
    return invalid('NODE_ENV', `must be one of ${NODE_ENVS.join(', ')}`);
  }
  return raw as PolicyAttestationNodeEnv;
}

function parseBoolean(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: boolean,
): boolean {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  if (raw === 'true') {
    return true;
  }
  if (raw === 'false') {
    return false;
  }
  return invalid(key, 'must be true or false');
}

function parseInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  options: { minimum: number; maximum?: number; defaultValue?: number },
): number {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    if (options.defaultValue === undefined) {
      return invalid(key, 'is required');
    }
    return options.defaultValue;
  }
  const value = Number(raw);
  const below = value < options.minimum;
  const above = options.maximum !== undefined && value > options.maximum;
  if (!Number.isSafeInteger(value) || below || above) {
    return invalid(
      key,
      options.maximum === undefined
        ? `must be an integer >= ${options.minimum}`
        : `must be an integer between ${options.minimum} and ${options.maximum}`,
    );
  }
  return value;
}

function parseOctalMode<T extends number>(
  env: NodeJS.ProcessEnv,
  key: string,
  allowed: readonly T[],
  defaultValue: T,
): T {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  if (!/^[0-7]{3,4}$/.test(raw)) {
    return invalid(key, 'must be an octal mode such as 0700, 2770 or 2750');
  }
  const value = Number.parseInt(raw, 8) as T;
  if (!allowed.includes(value)) {
    return invalid(key, `is not an allowed mode (${allowed.map((mode) => mode.toString(8)).join(', ')})`);
  }
  return value;
}

function safePath(
  env: NodeJS.ProcessEnv,
  key: string,
  repositoryRoot: string,
): string {
  const raw = requireString(env, key);
  if (!isAbsolute(raw) || raw.includes('\0')) {
    return invalid(key, 'must be an absolute path');
  }
  const resolved = resolve(raw);
  const root = resolve(repositoryRoot);
  const rel = relative(root, resolved);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    return invalid(key, 'must point outside the repository');
  }
  return resolved;
}

function commaList(env: NodeJS.ProcessEnv, key: string): string[] {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    return [];
  }
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
}

function parseFingerprint(env: NodeJS.ProcessEnv): string {
  const raw = requireString(env, 'POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT');
  if (!FINGERPRINT.test(raw)) {
    return invalid(
      'POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT',
      'must be a 64-character hex SHA-256 digest',
    );
  }
  return raw.toLowerCase();
}

function parseBindingIdentity(
  env: NodeJS.ProcessEnv,
): Omit<PolicyBinding, 'policyFingerprint'> {
  return {
    environment: requireString(env, 'POLICY_ATTESTATION_ENVIRONMENT'),
    brokerCluster: requireString(env, 'POLICY_ATTESTATION_BROKER_CLUSTER'),
    vhost: optionalString(env, 'POLICY_ATTESTATION_VHOST', '/'),
    queue: optionalString(env, 'POLICY_ATTESTATION_QUEUE', 'audit.events.ingest'),
  };
}

function parseExpectedBinding(env: NodeJS.ProcessEnv): PolicyBinding {
  return {
    ...parseBindingIdentity(env),
    policyFingerprint: parseFingerprint(env),
  };
}

const TIMING_ENV: readonly (readonly [keyof PolicyAttestationTiming, string])[] = [
  ['verifierIntervalMs', 'POLICY_ATTESTATION_VERIFIER_INTERVAL_MS'],
  ['verificationTimeoutMs', 'POLICY_ATTESTATION_VERIFICATION_TIMEOUT_MS'],
  ['attestationTtlMs', 'POLICY_ATTESTATION_ATTESTATION_TTL_MS'],
  ['challengeLifetimeMs', 'POLICY_ATTESTATION_CHALLENGE_LIFETIME_MS'],
  ['startupWaitMs', 'POLICY_ATTESTATION_STARTUP_WAIT_MS'],
  ['watchdogMs', 'POLICY_ATTESTATION_WATCHDOG_MS'],
  ['clockSkewMs', 'POLICY_ATTESTATION_CLOCK_SKEW_MS'],
];

function parseTiming(env: NodeJS.ProcessEnv): PolicyAttestationTiming {
  const overrides: { -readonly [K in keyof PolicyAttestationTiming]?: number } = {};
  for (const [field, key] of TIMING_ENV) {
    const raw = env[key];
    if (raw !== undefined && raw !== '') {
      overrides[field] = parseInteger(env, key, { minimum: 1 });
    }
  }
  try {
    return resolvePolicyAttestationTiming(overrides);
  } catch {
    return invalid(
      'POLICY_ATTESTATION timing',
      'values do not satisfy the protocol timing relationships',
    );
  }
}

function parseIdentity(
  env: NodeJS.ProcessEnv,
  nodeEnv: PolicyAttestationNodeEnv,
): PolicyAttestationRuntimeIdentity {
  const sameUid = parseBoolean(env, 'POLICY_ATTESTATION_SAME_UID', false);
  if (sameUid && nodeEnv === 'production') {
    return invalid(
      'POLICY_ATTESTATION_SAME_UID',
      'same-uid development mode is refused when NODE_ENV=production',
    );
  }
  if (sameUid) {
    const uid =
      typeof process.getuid === 'function' ? process.getuid() : undefined;
    if (uid === undefined) {
      return invalid(
        'POLICY_ATTESTATION_SAME_UID',
        'same-uid mode requires a platform uid source',
      );
    }
    return {
      isolation: 'same-uid-development',
      sameUid: true,
      verifierUid: uid,
      consumerUid: uid,
    };
  }
  const verifierUid = parseInteger(env, 'POLICY_ATTESTATION_VERIFIER_UID', {
    minimum: 0,
  });
  const consumerUid = parseInteger(env, 'POLICY_ATTESTATION_CONSUMER_UID', {
    minimum: 0,
  });
  if (verifierUid === consumerUid) {
    return invalid(
      'POLICY_ATTESTATION_VERIFIER_UID',
      'must differ from POLICY_ATTESTATION_CONSUMER_UID when same-uid mode is disabled',
    );
  }
  return {
    isolation: 'distinct-uid',
    sameUid: false,
    verifierUid,
    consumerUid,
  };
}

interface SharedInputs {
  readonly nodeEnv: PolicyAttestationNodeEnv;
  readonly identity: PolicyAttestationRuntimeIdentity;
  readonly challengeDirectory: string;
  readonly attestationDirectory: string;
  readonly challengeDirectoryMode: PolicyDirectoryMode;
  readonly attestationDirectoryMode: PolicyDirectoryMode;
  readonly challengeDocumentMode: PolicyDocumentMode;
  readonly attestationDocumentMode: PolicyDocumentMode;
  readonly publicKeyringPath: string;
  readonly expected: PolicyBinding;
  readonly timing: PolicyAttestationTiming;
}

function parseShared(
  env: NodeJS.ProcessEnv,
  options: PolicyAttestationConfigOptions,
): SharedInputs {
  const nodeEnv = parseNodeEnv(env);
  if (nodeEnv === 'production') {
    const reference = env['POLICY_ATTESTATION_T14_DECISION_REFERENCE'];
    if (reference === undefined || reference === '') {
      return invalid(
        'POLICY_ATTESTATION_T14_DECISION_REFERENCE',
        'is required in production; T14 signing-key custody and production authorization remain unresolved',
      );
    }
  }
  const identity = parseIdentity(env, nodeEnv);
  const documentDefault: PolicyDocumentMode = identity.sameUid ? 0o600 : 0o640;
  return {
    nodeEnv,
    identity,
    challengeDirectory: safePath(
      env,
      'POLICY_ATTESTATION_CHALLENGE_DIR',
      options.repositoryRoot,
    ),
    attestationDirectory: safePath(
      env,
      'POLICY_ATTESTATION_ATTESTATION_DIR',
      options.repositoryRoot,
    ),
    challengeDirectoryMode: parseOctalMode(
      env,
      'POLICY_ATTESTATION_CHALLENGE_DIR_MODE',
      CHALLENGE_DIRECTORY_MODES,
      identity.sameUid ? 0o700 : 0o2770,
    ),
    attestationDirectoryMode: parseOctalMode(
      env,
      'POLICY_ATTESTATION_ATTESTATION_DIR_MODE',
      ATTESTATION_DIRECTORY_MODES,
      identity.sameUid ? 0o700 : 0o2750,
    ),
    challengeDocumentMode: parseOctalMode(
      env,
      'POLICY_ATTESTATION_CHALLENGE_DOCUMENT_MODE',
      CHALLENGE_DOCUMENT_MODES,
      documentDefault,
    ),
    attestationDocumentMode: parseOctalMode(
      env,
      'POLICY_ATTESTATION_ATTESTATION_DOCUMENT_MODE',
      ATTESTATION_DOCUMENT_MODES,
      documentDefault,
    ),
    publicKeyringPath: safePath(
      env,
      'POLICY_ATTESTATION_KEYRING_FILE',
      options.repositoryRoot,
    ),
    expected: parseExpectedBinding(env),
    timing: parseTiming(env),
  };
}

function parseManagementUrl(env: NodeJS.ProcessEnv): string {
  const raw = requireString(env, 'POLICY_ATTESTATION_MANAGEMENT_URL');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return invalid(
      'POLICY_ATTESTATION_MANAGEMENT_URL',
      'must be a valid HTTP or HTTPS URL',
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return invalid(
      'POLICY_ATTESTATION_MANAGEMENT_URL',
      'must be an HTTP or HTTPS URL',
    );
  }
  if (url.username !== '' || url.password !== '') {
    return invalid(
      'POLICY_ATTESTATION_MANAGEMENT_URL',
      'must not contain credentials',
    );
  }
  if (url.search !== '' || url.hash !== '') {
    return invalid(
      'POLICY_ATTESTATION_MANAGEMENT_URL',
      'must not contain a query string or fragment',
    );
  }
  return raw.replace(/\/+$/, '');
}

function parseManagementCredentials(env: NodeJS.ProcessEnv): BrokerCredentials {
  return {
    username: requireString(env, 'POLICY_ATTESTATION_MANAGEMENT_USER'),
    password: requireString(env, 'POLICY_ATTESTATION_MANAGEMENT_PASSWORD'),
  };
}

function parseProbeConfig(
  env: NodeJS.ProcessEnv,
  expected: PolicyBinding,
): PolicyOperatorConfig {
  const delayedRetryMinMs = parseInteger(
    env,
    'POLICY_ATTESTATION_DELAYED_RETRY_MIN',
    { minimum: 1, defaultValue: 1_000 },
  );
  const delayedRetryMaxMs = parseInteger(
    env,
    'POLICY_ATTESTATION_DELAYED_RETRY_MAX',
    { minimum: 1, defaultValue: 30_000 },
  );
  if (delayedRetryMaxMs < delayedRetryMinMs) {
    return invalid(
      'POLICY_ATTESTATION_DELAYED_RETRY_MAX',
      'must be greater than or equal to POLICY_ATTESTATION_DELAYED_RETRY_MIN',
    );
  }
  const delayedRetryType = optionalString(
    env,
    'POLICY_ATTESTATION_DELAYED_RETRY_TYPE',
    'failed',
  );
  if (delayedRetryType !== 'failed') {
    return invalid(
      'POLICY_ATTESTATION_DELAYED_RETRY_TYPE',
      'must be exactly failed',
    );
  }
  const deliveryLimit = parseInteger(
    env,
    'POLICY_ATTESTATION_DELIVERY_LIMIT',
    { minimum: 1, defaultValue: 20 },
  );
  if (deliveryLimit !== 20) {
    return invalid('POLICY_ATTESTATION_DELIVERY_LIMIT', 'must be exactly 20');
  }
  return {
    mode: 'verify',
    managementUrl: parseManagementUrl(env),
    credentials: parseManagementCredentials(env),
    vhost: expected.vhost,
    queue: expected.queue,
    managedPolicyName: optionalString(
      env,
      'POLICY_ATTESTATION_MANAGED_POLICY_NAME',
      'audit.events.ingest.delayed-retry',
    ),
    managedPattern: optionalString(
      env,
      'POLICY_ATTESTATION_MANAGED_PATTERN',
      '^audit\\.events\\.ingest$',
    ),
    managedPriority: parseInteger(
      env,
      'POLICY_ATTESTATION_MANAGED_PRIORITY',
      { minimum: 0, defaultValue: 10 },
    ),
    applyTo: 'quorum_queues',
    delayedRetryType: 'failed',
    delayedRetryMinMs,
    delayedRetryMaxMs,
    deliveryLimit,
    dlx: optionalString(env, 'POLICY_ATTESTATION_DLX', 'audit.events.dlx'),
    dlqRoutingKey: optionalString(
      env,
      'POLICY_ATTESTATION_DLQ_ROUTING_KEY',
      'audit.event.v1.dlq',
    ),
    maxLength: parseInteger(env, 'POLICY_ATTESTATION_MAX_LENGTH', {
      minimum: 1,
      defaultValue: 100_000,
    }),
    maxLengthBytes: parseInteger(env, 'POLICY_ATTESTATION_MAX_LENGTH_BYTES', {
      minimum: 1,
      defaultValue: 104_857_600,
    }),
    ownershipAllowlist: commaList(
      env,
      'POLICY_ATTESTATION_OWNERSHIP_ALLOWLIST',
    ),
    approvedQueues: [],
    approvalReference: undefined,
    auditFilePath: '',
  };
}

/**
 * Documented placeholder policy fingerprint for the read-only fingerprint
 * helper. The helper never compares it: it prints the observed fingerprint for
 * `POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT`. The value cannot match a
 * real observation, so an accidental comparison always fails closed.
 */
export const POLICY_ATTESTATION_PROBE_PLACEHOLDER_FINGERPRINT = '0'.repeat(64);

export interface PolicyAttestationProbeConfig {
  readonly expected: PolicyBinding;
  readonly probe: PolicyOperatorConfig;
}

/**
 * Narrow bootstrap configuration for the read-only fingerprint helper. It
 * parses only the expected environment/broker binding, the optional vhost and
 * queue, the read-only management URL/credential and the managed-policy probe
 * options. It deliberately reads no private key, keyring, identity/uid, control
 * directory, T14 reference, verifier sequence/lock/state, health port or
 * expected fingerprint, so a fingerprint can be generated before those values
 * exist. `expected.policyFingerprint` is the documented placeholder above and is
 * never compared.
 */
export function buildPolicyAttestationProbeConfig(
  env: NodeJS.ProcessEnv,
): PolicyAttestationProbeConfig {
  const expected: PolicyBinding = {
    ...parseBindingIdentity(env),
    policyFingerprint: POLICY_ATTESTATION_PROBE_PLACEHOLDER_FINGERPRINT,
  };
  return { expected, probe: parseProbeConfig(env, expected) };
}

/** Build the consumer-only attestation configuration. */
export function buildPolicyAttestationConsumerConfig(
  env: NodeJS.ProcessEnv,
  options: PolicyAttestationConfigOptions,
): PolicyAttestationConsumerConfig {
  const shared = parseShared(env, options);
  return {
    ...shared,
    role: 'consumer',
    consumerStatePath: safePath(
      env,
      'POLICY_ATTESTATION_CONSUMER_STATE_FILE',
      options.repositoryRoot,
    ),
    replicaId: optionalString(
      env,
      'POLICY_ATTESTATION_REPLICA_ID',
      DEFAULT_REPLICA_ID,
    ),
  };
}

/** Build the verifier-only attestation configuration. */
export function buildPolicyAttestationVerifierConfig(
  env: NodeJS.ProcessEnv,
  options: PolicyAttestationConfigOptions,
): PolicyAttestationVerifierConfig {
  const shared = parseShared(env, options);
  const auditFile = env['POLICY_ATTESTATION_AUDIT_FILE'];
  const healthHost = optionalString(
    env,
    'POLICY_ATTESTATION_HEALTH_HOST',
    '127.0.0.1',
  );
  if (healthHost !== '127.0.0.1') {
    return invalid(
      'POLICY_ATTESTATION_HEALTH_HOST',
      'must be exactly 127.0.0.1 (the verifier is localhost-only)',
    );
  }
  return {
    ...shared,
    role: 'verifier',
    privateKeyPath: safePath(
      env,
      'POLICY_ATTESTATION_PRIVATE_KEY_FILE',
      options.repositoryRoot,
    ),
    verifierSequencePath: safePath(
      env,
      'POLICY_ATTESTATION_SEQUENCE_FILE',
      options.repositoryRoot,
    ),
    verifierLockPath: safePath(
      env,
      'POLICY_ATTESTATION_LOCK_FILE',
      options.repositoryRoot,
    ),
    auditFilePath:
      auditFile === undefined || auditFile === ''
        ? undefined
        : safePath(
            env,
            'POLICY_ATTESTATION_AUDIT_FILE',
            options.repositoryRoot,
          ),
    keyId: requireString(env, 'POLICY_ATTESTATION_KEY_ID'),
    probe: parseProbeConfig(env, shared.expected),
    healthHost: '127.0.0.1',
    healthPort: parseInteger(env, 'POLICY_ATTESTATION_HEALTH_PORT', {
      minimum: 1,
      maximum: 65_535,
      defaultValue: DEFAULT_HEALTH_PORT,
    }),
  };
}
