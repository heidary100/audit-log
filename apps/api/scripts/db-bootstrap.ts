/**
 * Thin operator wrapper: create/update audit_migrator and audit_app, then
 * grant schema/connect access. All decisions live in the covered
 * src/persistence/role-bootstrap.ts module. Never drops databases or volumes.
 */
import { config as loadEnv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import type { NodeEnv } from '../src/config/env.validation.js';
import {
  APPLICATION_ROLE,
  MIGRATION_ROLE,
  parseRoleUrl,
  runRoleBootstrap,
} from '../src/persistence/role-bootstrap.js';

const appDir = dirname(fileURLToPath(import.meta.url));
// Operator environment: `.env.operator` wins over the repository-root runtime
// `.env`. The legacy per-app `apps/api/.env` is intentionally ignored.
loadEnv({
  path: [resolve(appDir, '../../../.env.operator'), resolve(appDir, '../../../.env')],
  quiet: true,
});

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is required for the operator role bootstrap`);
  }
  return value;
}

function requireNodeEnv(): NodeEnv {
  const value = process.env['NODE_ENV'];
  if (value === 'development' || value === 'test' || value === 'production') {
    return value;
  }
  throw new Error('NODE_ENV must be explicitly development, test or production');
}

function requirePositiveInteger(name: string): number {
  const value = Number(requireEnv(name));
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

async function main(): Promise<void> {
  const nodeEnv = requireNodeEnv();
  const grantCreatedb = process.env['DB_BOOTSTRAP_CREATEDB'] === 'true';
  const bootstrapUrl = requireEnv('DATABASE_BOOTSTRAP_URL');
  const transactionTimeoutMs = requirePositiveInteger('INGEST_TRANSACTION_TIMEOUT_MS');

  const migrationRole = parseRoleUrl(requireEnv('DATABASE_MIGRATION_URL'), MIGRATION_ROLE);
  const applicationRole = parseRoleUrl(requireEnv('DATABASE_URL'), APPLICATION_ROLE);

  const client = new Client({ connectionString: bootstrapUrl });
  await client.connect();
  try {
    const result = await runRoleBootstrap(client, {
      nodeEnv,
      grantCreatedb,
      migrationRole,
      applicationRole,
      transactionTimeoutMs,
    });
    process.stdout.write(
      `Role bootstrap complete. created=[${result.created.join(',')}] updated=[${result.updated.join(',')}]\n`,
    );
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Role bootstrap failed: ${message}\n`);
  process.exitCode = 1;
});
