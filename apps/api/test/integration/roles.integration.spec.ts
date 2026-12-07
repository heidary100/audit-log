import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APPLICATION_ROLE,
  MIGRATION_ROLE,
  parseRoleUrl,
  runRoleBootstrap,
} from '../../src/persistence/role-bootstrap.js';
import { bootstrapUrl, integrationEnabled, queryable, appUrl, migrationUrl } from './helpers.js';

const enabled = integrationEnabled && bootstrapUrl !== undefined;

describe.skipIf(!enabled)('operator role bootstrap against the project PostgreSQL', () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({ connectionString: bootstrapUrl as string, max: 2 });
  });

  afterAll(async () => {
    await pool.end();
  });

  it('is idempotent and grants the documented role attributes', async () => {
    const config = {
      nodeEnv: 'development' as const,
      grantCreatedb: true,
      migrationRole: parseRoleUrl(migrationUrl as string, MIGRATION_ROLE),
      applicationRole: parseRoleUrl(appUrl as string, APPLICATION_ROLE),
    };

    const first = await runRoleBootstrap(queryable(pool), config);
    const second = await runRoleBootstrap(queryable(pool), config);
    expect([...first.created, ...first.updated]).toEqual(
      expect.arrayContaining([MIGRATION_ROLE, APPLICATION_ROLE]),
    );
    expect(second.created).toEqual([]);
    expect(second.updated).toEqual([MIGRATION_ROLE, APPLICATION_ROLE]);

    const roles = await pool.query<{
      rolname: string;
      rolcreatedb: boolean;
      rolsuper: boolean;
      rolcanlogin: boolean;
    }>(
      `SELECT rolname, rolcreatedb, rolsuper, rolcanlogin FROM pg_roles
       WHERE rolname IN ('audit_migrator', 'audit_app') ORDER BY rolname`,
    );
    expect(roles.rows).toEqual([
      { rolname: APPLICATION_ROLE, rolcreatedb: false, rolsuper: false, rolcanlogin: true },
      { rolname: MIGRATION_ROLE, rolcreatedb: true, rolsuper: false, rolcanlogin: true },
    ]);
  });

  it('does not create the deferred audit_archiver role', async () => {
    const role = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = 'audit_archiver'");
    expect(role.rowCount).toBe(0);
  });
});
