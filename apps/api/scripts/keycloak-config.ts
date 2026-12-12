/**
 * Thin operator entrypoint for the approved D2 one-shot Keycloak Admin REST
 * configuration path. All decisions live in the covered
 * `src/keycloak-admin/` modules.
 *
 * Only `.env.operator` is loaded: there is deliberately no runtime `.env` or
 * legacy `apps/api/.env` fallback for the dedicated `KEYCLOAK_CONFIG_ADMIN_*`
 * credentials. Credentials are never passed through argv or printed.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureAuditConsoleClient } from '../src/keycloak-admin/configure.js';
import { KEYCLOAK_ADMIN_TIMEOUT_MS } from '../src/keycloak-admin/rest-client.js';

const appDir = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(appDir, '../../..');
loadEnv({ path: resolve(repositoryRoot, '.env.operator'), quiet: true });

async function main(): Promise<void> {
  const result = await configureAuditConsoleClient({
    env: process.env,
    fixturePath: resolve(repositoryRoot, 'infra/keycloak/audit-dev-realm.json'),
    fetchFn: fetch,
    timeoutMs: KEYCLOAK_ADMIN_TIMEOUT_MS,
  });
  process.stdout.write(
    result.status === 'unchanged'
      ? 'audit-console already matches the audit-dev realm fixture; no changes applied.\n'
      : 'audit-console updated to match the audit-dev realm fixture; post-state verified.\n',
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Keycloak client configuration failed: ${message}\n`);
  process.exitCode = 1;
});
