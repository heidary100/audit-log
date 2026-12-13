import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * Browser E2E configuration for the read-only audit console.
 *
 * The fixture harness and all Node-only helpers live under `apps/console/e2e`
 * and are never imported by `src` or the Vite bundle. The webServer entries
 * start the existing development API, a real Phase 2 policy verifier and the
 * attested ingestion consumer plus the Vite console; PostgreSQL, RabbitMQ and
 * Keycloak are the isolated `audit-*` containers on their documented loopback
 * ports.
 *
 * Phase 2 introduced a mandatory fail-closed attestation gate, so the browser
 * suite now starts a real verifier and a real consumer with a per-run keyring,
 * policy fingerprint and durable acceptance state. That environment is
 * generated once by `e2e/scripts/phase2-attestation-env.ts`; the env marker
 * prevents the Playwright worker processes from generating a second one.
 */

const CONSOLE_ROOT = fileURLToPath(new URL('.', import.meta.url));
const API_DIRECTORY = fileURLToPath(new URL('../api', import.meta.url));
const PHASE2_ATTESTATION_SCRIPT = join(
  CONSOLE_ROOT,
  'e2e/scripts/phase2-attestation-env.ts',
);

const CONSOLE_ORIGIN = 'http://127.0.0.1:5174';
const API_ORIGIN = 'http://127.0.0.1:3100';
const VERIFIER_ORIGIN = 'http://127.0.0.1:3102';
const CONSUMER_METRICS_ORIGIN = 'http://127.0.0.1:3103';
const KEYCLOAK_ISSUER = 'http://127.0.0.1:8180/realms/audit-dev';

const PHASE2_REPORT_MARKER = 'AUDIT_CONSOLE_E2E_PHASE2_REPORT';
const PHASE2_ROOT_MARKER = 'AUDIT_CONSOLE_E2E_PHASE2_ROOT';

interface Phase2AttestationReport {
  readonly root: string;
  readonly reportPath: string;
  readonly consumerEnvironment: Record<string, string>;
  readonly verifierEnvironment: Record<string, string>;
  readonly verifierSecretEnvironmentPath: string;
}

function readPhase2Report(path: string): Phase2AttestationReport {
  return JSON.parse(readFileSync(path, 'utf8')) as Phase2AttestationReport;
}

/**
 * Generate (once per run) the Phase 2 verifier/consumer environment. The
 * generated report contains no credentials; the verifier management password
 * is in a separate `0600` file under the private temp root.
 */
function loadPhase2AttestationReport(): Phase2AttestationReport {
  const marker = process.env[PHASE2_REPORT_MARKER];
  if (marker !== undefined && marker !== '') {
    return readPhase2Report(marker);
  }
  let stdout: string;
  try {
    stdout = execFileSync(
      'pnpm',
      ['-C', API_DIRECTORY, 'exec', 'tsx', PHASE2_ATTESTATION_SCRIPT],
      {
        cwd: CONSOLE_ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 180_000,
      },
    );
  } catch (error: unknown) {
    const candidate =
      typeof error === 'object' && error !== null
        ? (error as { stderr?: unknown; message?: unknown })
        : undefined;
    const stderr =
      typeof candidate?.stderr === 'string' ? candidate.stderr.trim() : '';
    const message =
      stderr !== ''
        ? stderr
        : error instanceof Error
          ? error.message
          : String(error);
    throw new Error(
      `Phase 2 attestation environment generation failed. ${message}`,
    );
  }
  const report = JSON.parse(stdout.trim()) as Phase2AttestationReport;
  process.env[PHASE2_REPORT_MARKER] = report.reportPath;
  process.env[PHASE2_ROOT_MARKER] = report.root;
  return report;
}

const phase2 = loadPhase2AttestationReport();

function readVerifierSecretEnvironment(path: string): Record<string, string> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>;
}

/**
 * Per-run cursor key. The API and consumer require the same value; it is
 * generated in memory, never printed and never committed. `randomBytes(32)`
 * base64 is the canonical key material required by the M3 cursor guard.
 */
const cursorKey = randomBytes(32).toString('base64');

/**
 * Test-only API overrides. The normal dev throttle stays enabled; the
 * threshold is raised above the suite's request rate so the suite does not
 * trip it. Actual 429 behavior is verified separately with a deliberately
 * low-limit API (see e2e/README.md and e2e/scripts/verify-api-throttle.ts).
 */
const apiServerEnv = {
  NODE_ENV: 'development',
  PORT: '3100',
  KEYCLOAK_ISSUER_URL: KEYCLOAK_ISSUER,
  KEYCLOAK_CLIENT_ID: 'audit-service',
  KEYCLOAK_AUDIENCE: 'audit-service',
  AUDIT_READ_SCOPE: 'global',
  AUDIT_SYNTHETIC_DATA_ONLY: 'true',
  AUDIT_CURSOR_HMAC_KEY: cursorKey,
  AUDIT_CURSOR_ACTIVE_KEY_ID: 'e2e-active',
  QUERY_RATE_LIMIT_MAX_REQUESTS: '2000',
  QUERY_RATE_LIMIT_WINDOW_SECONDS: '60',
  // The long-lived isolated development database already contains more than
  // the 1000-row development rejection default. Raise only the test budget;
  // the bounded rejection-store guard remains active and no data is deleted.
  REJECTION_STORE_MAX_ROWS: '5000',
  REJECTION_STORE_MAX_BYTES: '67108864',
} as const;

const consumerServerEnv = {
  ...phase2.consumerEnvironment,
  // Same test-only rejection budget as the API: the long-lived isolated
  // development database already holds more than the 1000-row development
  // default. Only the budget is raised; the bounded guard stays active.
  REJECTION_STORE_MAX_ROWS: '5000',
  REJECTION_STORE_MAX_BYTES: '67108864',
  CONSUMER_METRICS_PORT: '3103',
} as const;

const verifierServerEnv = {
  ...phase2.verifierEnvironment,
  ...readVerifierSecretEnvironment(phase2.verifierSecretEnvironmentPath),
} as const;

const consoleServerEnv = {
  NODE_ENV: 'development',
  VITE_API_BASE_URL: '',
  VITE_KEYCLOAK_URL: 'http://127.0.0.1:8180',
  VITE_KEYCLOAK_REALM: 'audit-dev',
  VITE_KEYCLOAK_CLIENT_ID: 'audit-console',
  VITE_AUTH_DISABLED: 'false',
} as const;

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  globalTeardown: './e2e/global-teardown.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [['list']],
  use: {
    baseURL: CONSOLE_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'pnpm -C ../api exec nest start --watch',
      url: `${API_ORIGIN}/health/ready`,
      timeout: 120_000,
      reuseExistingServer: true,
      env: apiServerEnv,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // Real Phase 2 verifier: signs attestations for the generated keyring and
      // runs the read-only policy probe. It never applies broker policy.
      command: 'pnpm -C ../api verifier:start',
      url: `${VERIFIER_ORIGIN}/health/ready`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: verifierServerEnv,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // Real Phase 2 consumer: fails closed unless the verifier attests, and
      // exposes metrics/health only after the gate and startup succeeded.
      // 3103 avoids a normal development consumer on 3101.
      command: 'pnpm -C ../api consumer:start',
      url: `${CONSUMER_METRICS_ORIGIN}/metrics`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: consumerServerEnv,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: 'pnpm dev',
      url: `${CONSOLE_ORIGIN}/`,
      timeout: 60_000,
      reuseExistingServer: true,
      env: consoleServerEnv,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // Development-only bypass instance used to scan the always-visible
      // bypass-labelled shell and its 401 state. It is a second Vite dev server
      // on a documented non-conflicting port; the production build rejects the
      // flag and this server is never part of the production artifact.
      command: 'pnpm exec vite --port 5175 --strictPort --bypass-lock',
      url: 'http://127.0.0.1:5175/',
      timeout: 60_000,
      reuseExistingServer: true,
      env: { ...consoleServerEnv, VITE_AUTH_DISABLED: 'true' },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
