/**
 * Operator-only RabbitMQ bootstrap. Creates the three development accounts,
 * permissions and the pre-provisioned topology idempotently. Never deletes a
 * shared resource. All policy lives in covered src/broker modules.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootstrapBroker } from '../src/broker/bootstrap.js';
import { buildBrokerOperatorConfig } from '../src/broker/config.js';
import { HttpManagementClient } from '../src/broker/management-client.js';

const appDir = dirname(fileURLToPath(import.meta.url));
// Operator environment: `.env.operator` wins over the repository-root runtime
// `.env`. The legacy per-app `apps/api/.env` is intentionally ignored.
loadEnv({
  path: [resolve(appDir, '../../../.env.operator'), resolve(appDir, '../../../.env')],
  quiet: true,
});

async function main(): Promise<void> {
  const operator = buildBrokerOperatorConfig(process.env);
  const admin = new HttpManagementClient(
    operator.managementUrl,
    operator.adminCredentials.username,
    operator.adminCredentials.password,
  );
  const bootstrap = new HttpManagementClient(
    operator.managementUrl,
    operator.config.bootstrapAccount.username,
    operator.config.bootstrapAccount.password,
  );

  const result = await bootstrapBroker(admin, bootstrap, operator.config);
  process.stdout.write(
    `Broker bootstrap complete. accounts=[${result.accounts.join(',')}] topology=[${result.topology.join(',')}]\n`,
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Broker bootstrap failed: ${message}\n`);
  process.exitCode = 1;
});
