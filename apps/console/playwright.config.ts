import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

/**
 * Browser E2E configuration for the read-only audit console.
 *
 * The fixture harness and all Node-only helpers live under `apps/console/e2e`
 * and are never imported by `src` or the Vite bundle. The webServer entries
 * start the existing development API and ingestion consumer plus the Vite
 * console; PostgreSQL, RabbitMQ and Keycloak are the isolated `audit-*`
 * containers on their documented loopback ports.
 */

const CONSOLE_ORIGIN = 'http://127.0.0.1:5174';
const API_ORIGIN = 'http://127.0.0.1:3100';
const CONSUMER_METRICS_ORIGIN = 'http://127.0.0.1:3101';
const KEYCLOAK_ISSUER = 'http://127.0.0.1:8180/realms/audit-dev';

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
  ...apiServerEnv,
  CONSUMER_METRICS_PORT: '3101',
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
      command: 'pnpm -C ../api consumer:start',
      url: `${CONSUMER_METRICS_ORIGIN}/metrics`,
      timeout: 120_000,
      reuseExistingServer: true,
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
