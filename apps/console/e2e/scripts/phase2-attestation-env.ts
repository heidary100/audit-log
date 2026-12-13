/**
 * Phase 2 browser-acceptance attestation harness.
 *
 * The mandatory policy-attestation startup gate makes the ingestion consumer
 * fail closed unless a verifier, a keyring, an expected policy fingerprint and
 * durable acceptance state exist. This script prepares that environment inside
 * a private temporary root so the Playwright suite can start a real verifier
 * and a real consumer without a gate bypass:
 *
 * - It loads the repository `.env.operator` then `.env` (process environment
 *   wins) and never prints a credential.
 * - It generates a per-run Ed25519 key pair and public keyring, and initializes
 *   only the consumer acceptance state and verifier sequence under the root.
 * - It runs the read-only `verifier:fingerprint` helper to obtain the expected
 *   policy fingerprint. It never applies a broker policy: when the policy is
 *   missing it fails fast and tells the operator to apply it separately.
 * - It prints one JSON report with non-secret values only. Management
 *   credentials live in a separate `0600` file referenced by the report, which
 *   only the Playwright config (server-side) reads for the verifier process.
 *
 * Playwright invokes this with an absolute path (see `playwright.config.ts`);
 * from the repository root the equivalent command is:
 *   pnpm -C apps/api exec tsx ../console/e2e/scripts/phase2-attestation-env.ts
 */
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const consoleRoot = resolve(scriptDirectory, '../..');
const repositoryRoot = resolve(consoleRoot, '../..');
const apiDirectory = resolve(repositoryRoot, 'apps/api');

const KEY_ID = 'e2e-key';
const REPLICA_ID = 'audit-console-e2e';
const CONSUMER_METRICS_PORT = '3103';
const BINDING = {
  environment: 'development',
  brokerCluster: 'rabbit@local',
  vhost: '/',
  queue: 'audit.events.ingest',
} as const;

interface PolicyBinding {
  readonly environment: string;
  readonly brokerCluster: string;
  readonly vhost: string;
  readonly queue: string;
  readonly policyFingerprint: string;
}

interface FingerprintResult {
  readonly expectedBinding: PolicyBinding;
  readonly policyFingerprint: string;
}

type Env = Record<string, string>;

/**
 * The private root created by this run. It is cleared only after the report is
 * printed; a failed generation removes it so no generated key material is left
 * behind. Normal runs hand ownership to the Playwright global teardown.
 */
let activeRoot: string | null = null;

function loadRepositoryEnvironment(): void {
  for (const file of ['.env.operator', '.env']) {
    try {
      process.loadEnvFile(resolve(repositoryRoot, file));
    } catch {
      // Optional: a missing operator/runtime file is reported by the helper
      // command that actually needs a value, never by this loader.
    }
  }
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return '';
}

/**
 * Bound and de-identify a child-process failure. Management URLs with
 * embedded credentials and any host/user/password text are removed before the
 * message reaches the console or a test report.
 */
function boundedFailure(error: unknown, secretValues: readonly string[]): string {
  const candidate =
    typeof error === 'object' && error !== null
      ? (error as { stderr?: unknown; stdout?: unknown; message?: unknown })
      : undefined;
  const raw =
    textOf(candidate?.stderr).trim() ||
    textOf(candidate?.stdout).trim() ||
    textOf(candidate?.message) ||
    'unknown error';
  let message = raw
    .replace(/\/\/[^/\s:@]+:[^/\s@]*@/g, '//***@')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(-3)
    .join(' ');
  for (const secret of secretValues) {
    if (secret !== '') message = message.split(secret).join('***');
  }
  return message.slice(0, 400);
}

function baseEnvironment(): Env {
  const base: Env = {
    PATH: process.env['PATH'] ?? '',
    HOME: process.env['HOME'] ?? tmpdir(),
    TMPDIR: tmpdir(),
    DO_NOT_TRACK: '1',
  };
  const lang = process.env['LANG'];
  if (lang !== undefined && lang !== '') base['LANG'] = lang;
  return base;
}

function firstDefined(...values: readonly (string | undefined)[]): string {
  for (const value of values) {
    if (value !== undefined && value !== '') return value;
  }
  return '';
}

/**
 * Read-only management credentials. The verifier has a dedicated read-only
 * account in the operator files; the documented development fallbacks are the
 * broker's development account when no dedicated policy account exists.
 */
function managementSettings(env: NodeJS.ProcessEnv): {
  readonly url: string;
  readonly user: string;
  readonly password: string;
} {
  return {
    url: firstDefined(
      env['POLICY_ATTESTATION_MANAGEMENT_URL'],
      env['RABBITMQ_MANAGEMENT_URL'],
    ),
    user: firstDefined(
      env['POLICY_ATTESTATION_MANAGEMENT_USER'],
      env['RABBITMQ_DEFAULT_USER'],
    ),
    password: firstDefined(
      env['POLICY_ATTESTATION_MANAGEMENT_PASSWORD'],
      env['RABBITMQ_DEFAULT_PASS'],
    ),
  };
}

/**
 * Policy-shape options shared by the fingerprint probe and the verifier. They
 * must describe the same effective policy the operator applied, so the same
 * `RABBITMQ_*` values are mapped to their `POLICY_ATTESTATION_*` names.
 */
function policyOptionEnvironment(env: NodeJS.ProcessEnv): Env {
  const mapping: readonly (readonly [target: string, source: string])[] = [
    ['POLICY_ATTESTATION_MAX_LENGTH', 'RABBITMQ_MAX_LENGTH'],
    ['POLICY_ATTESTATION_MAX_LENGTH_BYTES', 'RABBITMQ_MAX_LENGTH_BYTES'],
    ['POLICY_ATTESTATION_DELIVERY_LIMIT', 'RABBITMQ_DELIVERY_LIMIT'],
    ['POLICY_ATTESTATION_DLX', 'RABBITMQ_DLX'],
    ['POLICY_ATTESTATION_DLQ_ROUTING_KEY', 'RABBITMQ_DLQ_ROUTING_KEY'],
    [
      'POLICY_ATTESTATION_DELAYED_RETRY_MIN',
      'RABBITMQ_POLICY_DELAYED_RETRY_MIN',
    ],
    [
      'POLICY_ATTESTATION_DELAYED_RETRY_MAX',
      'RABBITMQ_POLICY_DELAYED_RETRY_MAX',
    ],
    [
      'POLICY_ATTESTATION_MANAGED_POLICY_NAME',
      'RABBITMQ_POLICY_MANAGED_NAME',
    ],
    ['POLICY_ATTESTATION_MANAGED_PATTERN', 'RABBITMQ_POLICY_MANAGED_PATTERN'],
    [
      'POLICY_ATTESTATION_MANAGED_PRIORITY',
      'RABBITMQ_POLICY_MANAGED_PRIORITY',
    ],
  ];
  const options: Env = {};
  for (const [target, source] of mapping) {
    const value = env[source];
    if (value !== undefined && value !== '') options[target] = value;
  }
  return options;
}

function runCommand(
  arguments_: readonly string[],
  environment: Env,
  label: string,
  secrets: readonly string[],
): string {
  try {
    return execFileSync('pnpm', ['-C', apiDirectory, ...arguments_], {
      cwd: repositoryRoot,
      env: environment,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
    });
  } catch (error: unknown) {
    throw new Error(`${label} failed: ${boundedFailure(error, secrets)}`);
  }
}

function parseFingerprintResult(
  stdout: string,
  secrets: readonly string[],
): FingerprintResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim()) as unknown;
  } catch {
    throw new Error(
      `The verifier fingerprint helper did not print JSON: ${boundedFailure(
        { stdout },
        secrets,
      )}`,
    );
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('The verifier fingerprint helper returned an unexpected shape');
  }
  const record = parsed as Record<string, unknown>;
  const fingerprint = record['policyFingerprint'];
  const binding = record['expectedBinding'];
  if (
    typeof fingerprint !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(fingerprint) ||
    typeof binding !== 'object' ||
    binding === null
  ) {
    throw new Error('The verifier fingerprint helper returned an unexpected shape');
  }
  const bindingRecord = binding as Record<string, unknown>;
  const fields = ['environment', 'brokerCluster', 'vhost', 'queue'] as const;
  for (const field of fields) {
    if (typeof bindingRecord[field] !== 'string') {
      throw new Error(
        'The verifier fingerprint helper returned an incomplete binding',
      );
    }
  }
  return {
    expectedBinding: {
      environment: bindingRecord['environment'] as string,
      brokerCluster: bindingRecord['brokerCluster'] as string,
      vhost: bindingRecord['vhost'] as string,
      queue: bindingRecord['queue'] as string,
      policyFingerprint: fingerprint.toLowerCase(),
    },
    policyFingerprint: fingerprint.toLowerCase(),
  };
}

async function createControlTree(): Promise<{
  readonly root: string;
  readonly directories: {
    readonly challenges: string;
    readonly attestations: string;
    readonly keys: string;
    readonly consumer: string;
    readonly verifier: string;
  };
}> {
  const root = await mkdtemp(join(tmpdir(), 'audit-console-e2e-attestation-'));
  await chmod(root, 0o700);
  const directories = {
    challenges: join(root, 'challenges'),
    attestations: join(root, 'attestations'),
    keys: join(root, 'keys'),
    consumer: join(root, 'consumer'),
    verifier: join(root, 'verifier'),
  };
  for (const directory of Object.values(directories)) {
    await mkdir(directory, { mode: 0o700 });
    await chmod(directory, 0o700);
  }
  return { root, directories };
}

async function writeKeyMaterial(directories: {
  readonly keys: string;
}): Promise<{ readonly privateKeyPath: string; readonly keyringPath: string }> {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const privateKeyPath = join(directories.keys, 'verifier-private.pem');
  const keyringPath = join(directories.keys, 'keyring.json');
  await writeFile(
    privateKeyPath,
    privateKey.export({ type: 'pkcs8', format: 'pem' }),
    { mode: 0o600 },
  );
  await chmod(privateKeyPath, 0o600);
  await writeFile(
    keyringPath,
    `${JSON.stringify(
      {
        keys: [
          {
            keyId: KEY_ID,
            publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
          },
        ],
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  await chmod(keyringPath, 0o600);
  return { privateKeyPath, keyringPath };
}

async function main(): Promise<void> {
  loadRepositoryEnvironment();

  const management = managementSettings(process.env);
  if (management.url === '' || management.user === '' || management.password === '') {
    throw new Error(
      'Policy-attestation management configuration is missing. Set POLICY_ATTESTATION_MANAGEMENT_URL/USER/PASSWORD or the development RABBITMQ_MANAGEMENT_URL/RABBITMQ_DEFAULT_USER/RABBITMQ_DEFAULT_PASS values.',
    );
  }
  const secrets = [management.password];

  const { root, directories } = await createControlTree();
  activeRoot = root;
  const { privateKeyPath, keyringPath } = await writeKeyMaterial(directories);
  const consumerStatePath = join(directories.consumer, 'accepted.json');
  const sequencePath = join(directories.verifier, 'sequence.json');
  const lockPath = join(directories.verifier, 'verifier.lock');
  const secretEnvironmentPath = join(directories.verifier, 'management-env.json');
  const reportPath = join(root, 'phase2-report.json');

  const policyOptions = policyOptionEnvironment(process.env);

  const probeEnvironment: Env = {
    ...baseEnvironment(),
    ...policyOptions,
    POLICY_ATTESTATION_ENVIRONMENT: BINDING.environment,
    POLICY_ATTESTATION_BROKER_CLUSTER: BINDING.brokerCluster,
    POLICY_ATTESTATION_VHOST: BINDING.vhost,
    POLICY_ATTESTATION_QUEUE: BINDING.queue,
    POLICY_ATTESTATION_MANAGEMENT_URL: management.url,
    POLICY_ATTESTATION_MANAGEMENT_USER: management.user,
    POLICY_ATTESTATION_MANAGEMENT_PASSWORD: management.password,
  };

  let fingerprint: FingerprintResult;
  try {
    fingerprint = parseFingerprintResult(
      runCommand(
        ['verifier:fingerprint'],
        probeEnvironment,
        'Verifier fingerprint probe',
        secrets,
      ),
      secrets,
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('policy_missing')) {
      throw new Error(
        'The broker managed delayed-retry policy is missing, so the verifier cannot attest. Apply it first with `pnpm -C apps/api broker:policy:apply` (owner-approved, not automatic), then re-run the browser suite. This harness never applies broker policy.',
      );
    }
    throw error;
  }

  const binding = fingerprint.expectedBinding;
  if (
    binding.environment !== BINDING.environment ||
    binding.brokerCluster !== BINDING.brokerCluster ||
    binding.vhost !== BINDING.vhost ||
    binding.queue !== BINDING.queue
  ) {
    throw new Error(
      'The verifier fingerprint helper observed an unexpected policy binding; refusing to start the acceptance harness.',
    );
  }

  const sharedEnvironment: Env = {
    ...policyOptions,
    NODE_ENV: 'development',
    POLICY_ATTESTATION_ENVIRONMENT: binding.environment,
    POLICY_ATTESTATION_BROKER_CLUSTER: binding.brokerCluster,
    POLICY_ATTESTATION_VHOST: binding.vhost,
    POLICY_ATTESTATION_QUEUE: binding.queue,
    POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT: fingerprint.policyFingerprint,
    POLICY_ATTESTATION_CHALLENGE_DIR: directories.challenges,
    POLICY_ATTESTATION_ATTESTATION_DIR: directories.attestations,
    POLICY_ATTESTATION_CHALLENGE_DIR_MODE: '0700',
    POLICY_ATTESTATION_ATTESTATION_DIR_MODE: '0700',
    POLICY_ATTESTATION_CHALLENGE_DOCUMENT_MODE: '0600',
    POLICY_ATTESTATION_ATTESTATION_DOCUMENT_MODE: '0600',
    POLICY_ATTESTATION_KEYRING_FILE: keyringPath,
    POLICY_ATTESTATION_SAME_UID: 'true',
    POLICY_ATTESTATION_CONSUMER_STATE_FILE: consumerStatePath,
    POLICY_ATTESTATION_REPLICA_ID: REPLICA_ID,
    // Fast, protocol-valid timing: watchdog and verification timeout must not
    // exceed the verifier interval, startup wait must cover one interval, and
    // the TTL must cover the verification timeout plus clock skew.
    POLICY_ATTESTATION_VERIFIER_INTERVAL_MS: '1000',
    POLICY_ATTESTATION_VERIFICATION_TIMEOUT_MS: '1000',
    POLICY_ATTESTATION_ATTESTATION_TTL_MS: '60000',
    POLICY_ATTESTATION_CHALLENGE_LIFETIME_MS: '60000',
    POLICY_ATTESTATION_STARTUP_WAIT_MS: '30000',
    POLICY_ATTESTATION_WATCHDOG_MS: '1000',
    POLICY_ATTESTATION_CLOCK_SKEW_MS: '5000',
  };

  const consumerEnvironment: Env = {
    ...sharedEnvironment,
    CONSUMER_METRICS_HOST: '127.0.0.1',
    CONSUMER_METRICS_PORT,
  };

  const verifierEnvironment: Env = {
    ...sharedEnvironment,
    POLICY_ATTESTATION_PRIVATE_KEY_FILE: privateKeyPath,
    POLICY_ATTESTATION_SEQUENCE_FILE: sequencePath,
    POLICY_ATTESTATION_LOCK_FILE: lockPath,
    POLICY_ATTESTATION_KEY_ID: KEY_ID,
    POLICY_ATTESTATION_HEALTH_HOST: '127.0.0.1',
    POLICY_ATTESTATION_HEALTH_PORT: '3102',
    POLICY_ATTESTATION_MANAGEMENT_URL: management.url,
    POLICY_ATTESTATION_MANAGEMENT_USER: management.user,
  };

  // Management credentials live only in this 0600 file under the private root.
  await writeFile(
    secretEnvironmentPath,
    `${JSON.stringify({
      POLICY_ATTESTATION_MANAGEMENT_URL: management.url,
      POLICY_ATTESTATION_MANAGEMENT_USER: management.user,
      POLICY_ATTESTATION_MANAGEMENT_PASSWORD: management.password,
    })}\n`,
    { mode: 0o600 },
  );
  await chmod(secretEnvironmentPath, 0o600);

  const initEnvironment: Env = {
    ...baseEnvironment(),
    ...verifierEnvironment,
    POLICY_ATTESTATION_MANAGEMENT_PASSWORD: management.password,
  };
  runCommand(
    ['consumer:state:init', '--confirm'],
    initEnvironment,
    'Consumer acceptance-state initialization',
    secrets,
  );
  runCommand(
    ['verifier:sequence:init', '--confirm'],
    initEnvironment,
    'Verifier sequence initialization',
    secrets,
  );

  const report = {
    root,
    reportPath,
    paths: {
      challenges: directories.challenges,
      attestations: directories.attestations,
      keys: directories.keys,
      consumer: directories.consumer,
      verifier: directories.verifier,
      privateKey: privateKeyPath,
      keyring: keyringPath,
      consumerState: consumerStatePath,
      sequence: sequencePath,
      lock: lockPath,
      verifierSecretEnvironment: secretEnvironmentPath,
    },
    expectedBinding: binding,
    policyFingerprint: fingerprint.policyFingerprint,
    keyId: KEY_ID,
    sharedEnvironment,
    consumerEnvironment,
    verifierEnvironment,
    verifierSecretEnvironmentPath: secretEnvironmentPath,
  };

  // Non-secret report only. It never contains a management password.
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, {
    mode: 0o600,
  });
  await chmod(reportPath, 0o600);

  process.stdout.write(`${JSON.stringify(report)}\n`);
  // The report has reached the Playwright config; teardown owns the root now.
  activeRoot = null;
}

main().catch(async (error: unknown) => {
  if (activeRoot !== null) {
    await rm(activeRoot, { recursive: true, force: true }).catch(() => undefined);
  }
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Phase 2 attestation harness failed: ${message}\n`);
  process.exitCode = 1;
});
