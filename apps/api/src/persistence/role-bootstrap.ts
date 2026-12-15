import type { NodeEnv } from '../config/env.validation.js';
import {
  POSTGRES_TRANSACTION_TIMEOUT_MIN_VERSION,
  deriveTransactionTimeoutSetting,
  parseServerVersionNum,
} from '../config/transaction-timeout.js';
import type { Queryable } from './queryable.js';

export const MIGRATION_ROLE = 'audit_migrator';
export const APPLICATION_ROLE = 'audit_app';

export interface RoleCredential {
  readonly username: string;
  readonly password: string;
}

export interface RoleBootstrapConfig {
  readonly nodeEnv: NodeEnv;
  readonly grantCreatedb: boolean;
  readonly migrationRole: RoleCredential;
  readonly applicationRole: RoleCredential;
  /**
   * Maximum ingestion transaction duration. When supplied, the idempotent
   * `ALTER ROLE audit_app SET transaction_timeout` setting is applied so both
   * the API and ingestion-consumer pools inherit the same bound.
   */
  readonly transactionTimeoutMs?: number;
}

export interface RoleBootstrapResult {
  readonly created: string[];
  readonly updated: string[];
}

export function assertRoleBootstrapAllowed(nodeEnv: NodeEnv, grantCreatedb: boolean): void {
  if (nodeEnv === 'production' && grantCreatedb) {
    throw new Error(
      'Refusing to grant the development CREATEDB privilege when NODE_ENV=production',
    );
  }
}

export function parseRoleUrl(
  raw: string,
  expectedUsername: string,
  allowedProtocols: readonly string[] = ['postgresql:', 'postgres:'],
): RoleCredential {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Role bootstrap URL must be a valid URL for ${expectedUsername}`);
  }
  if (!allowedProtocols.includes(url.protocol)) {
    throw new Error(`Role bootstrap URL must use one of: ${allowedProtocols.join(', ')}`);
  }
  const username = decodeURIComponent(url.username);
  if (username !== expectedUsername) {
    throw new Error(`Role bootstrap URL must authenticate as exactly ${expectedUsername}`);
  }
  const password = decodeURIComponent(url.password);
  if (password === '') {
    throw new Error(`Role bootstrap URL for ${expectedUsername} must include a password`);
  }
  return { username, password };
}

async function roleExists(db: Queryable, role: string): Promise<boolean> {
  const result = await db.query<{ exists: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS exists',
    [role],
  );
  return result.rows[0]?.exists === true;
}

async function executeFormatted(
  db: Queryable,
  template: string,
  values: string[],
): Promise<void> {
  const formatted = await db.query<{ sql: string }>(
    'SELECT format($1::text, VARIADIC $2::text[]) AS sql',
    [template, values],
  );
  const sql = formatted.rows[0]?.sql;
  if (sql === undefined) {
    throw new Error('Database did not return formatted role-bootstrap SQL');
  }
  await db.query(sql);
}

async function upsertRole(
  db: Queryable,
  credential: RoleCredential,
  attributes: string,
): Promise<'created' | 'updated'> {
  const exists = await roleExists(db, credential.username);
  const verb = exists ? 'ALTER' : 'CREATE';
  await executeFormatted(db, `${verb} ROLE %I LOGIN PASSWORD %L ${attributes}`, [
    credential.username,
    credential.password,
  ]);
  return exists ? 'updated' : 'created';
}

async function grantDatabaseAccess(
  db: Queryable,
  role: string,
  allowCreate: boolean,
): Promise<void> {
  const template = allowCreate
    ? 'GRANT CONNECT, CREATE ON DATABASE %I TO %I'
    : 'GRANT CONNECT ON DATABASE %I TO %I';
  const formatted = await db.query<{ sql: string }>(
    'SELECT format($1::text, current_database(), $2::text) AS sql',
    [template, role],
  );
  const sql = formatted.rows[0]?.sql;
  if (sql === undefined) {
    throw new Error('Database did not return formatted GRANT DATABASE SQL');
  }
  await db.query(sql);
}

/**
 * Idempotent, operator-only role bootstrap. It creates/updates the migration
 * and application logins, grants schema/connect access, and never drops a
 * database, schema, table, volume or role. The development CREATEDB privilege
 * is granted only to audit_migrator and is refused in production.
 */
export async function runRoleBootstrap(
  db: Queryable,
  config: RoleBootstrapConfig,
): Promise<RoleBootstrapResult> {
  assertRoleBootstrapAllowed(config.nodeEnv, config.grantCreatedb);

  const migrationAttributes = [
    'NOSUPERUSER',
    config.grantCreatedb ? 'CREATEDB' : 'NOCREATEDB',
    'NOCREATEROLE',
    'NOREPLICATION',
    'NOBYPASSRLS',
  ].join(' ');
  const applicationAttributes =
    'NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';

  const created: string[] = [];
  const updated: string[] = [];

  const migrationOutcome = await upsertRole(db, config.migrationRole, migrationAttributes);
  const applicationOutcome = await upsertRole(db, config.applicationRole, applicationAttributes);
  (migrationOutcome === 'created' ? created : updated).push(config.migrationRole.username);
  (applicationOutcome === 'created' ? created : updated).push(config.applicationRole.username);

  await executeFormatted(db, 'GRANT USAGE, CREATE ON SCHEMA public TO %I', [
    config.migrationRole.username,
  ]);
  await executeFormatted(db, 'GRANT USAGE ON SCHEMA public TO %I', [
    config.applicationRole.username,
  ]);
  await executeFormatted(db, 'REVOKE CREATE ON SCHEMA public FROM %I', [
    config.applicationRole.username,
  ]);
  if (config.transactionTimeoutMs !== undefined) {
    const timeoutSetting = deriveTransactionTimeoutSetting(config.transactionTimeoutMs);
    const versionResult = await db.query<{ server_version_num?: unknown }>(
      "SELECT current_setting('server_version_num')::int AS server_version_num",
    );
    const serverVersionNum = parseServerVersionNum(
      versionResult.rows[0]?.server_version_num,
    );
    if (
      serverVersionNum === undefined ||
      serverVersionNum >= POSTGRES_TRANSACTION_TIMEOUT_MIN_VERSION
    ) {
      await executeFormatted(db, 'ALTER ROLE %I SET transaction_timeout = %L', [
        config.applicationRole.username,
        timeoutSetting,
      ]);
    } else {
      await executeFormatted(db, 'ALTER ROLE %I SET statement_timeout = %L', [
        config.applicationRole.username,
        timeoutSetting,
      ]);
      await executeFormatted(
        db,
        'ALTER ROLE %I SET idle_in_transaction_session_timeout = %L',
        [config.applicationRole.username, timeoutSetting],
      );
    }
  }
  await grantDatabaseAccess(db, config.migrationRole.username, true);
  await grantDatabaseAccess(db, config.applicationRole.username, false);

  return { created, updated };
}
