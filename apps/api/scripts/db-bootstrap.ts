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
loadEnv({
  path: [
    resolve(appDir, '../../../.env.operator'),
    resolve(appDir, '../../../.env'),
    resolve(appDir, '../.env'),
  ],
  quiet: true,
});

function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is required for the operator role bootstrap`);
  }
  return value;
}

async function main(): Promise<void> {
  const nodeEnv = (process.env['NODE_ENV'] ?? 'development') as NodeEnv;
  const grantCreatedb = (process.env['DB_BOOTSTRAP_CREATEDB'] ?? 'true') !== 'false';
  const bootstrapUrl = requireEnv('DATABASE_BOOTSTRAP_URL');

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
