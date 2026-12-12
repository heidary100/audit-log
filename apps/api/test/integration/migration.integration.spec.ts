import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectDatabaseUrl } from '../project-database.js';
import {
  integrationEnabled,
  migrationPool,
  uuid,
} from './helpers.js';

const migrationPath = 'prisma/migrations/20261207120000_init/migration.sql';
const migrationsDir = 'prisma/migrations';

describe.skipIf(!integrationEnabled)('migration safety and rollback', () => {
  let pool: ReturnType<typeof migrationPool>;

  beforeAll(() => {
    pool = migrationPool();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('contains no destructive statement in any migration', () => {
    const files = readdirSync(resolve(process.cwd(), migrationsDir), { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.endsWith('.sql'));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      const sql = readFileSync(resolve(process.cwd(), migrationsDir, file), 'utf8');
      expect(sql, file).not.toMatch(/\bDROP\s+(TABLE|DATABASE|SCHEMA|VOLUME|INDEX)\b/i);
      expect(sql, file).not.toMatch(/(^|\n)\s*TRUNCATE\b/i);
      expect(sql, file).not.toMatch(/(^|\n)\s*DELETE\s+FROM\b/i);
      expect(file.endsWith('down.sql'), file).toBe(false);
    }
    expect(existsSync(resolve(process.cwd(), migrationsDir, '20261207120000_init/down.sql'))).toBe(
      false,
    );
  });

  it('refuses non-project databases through the isolation guard', () => {
    const isolated = process.env['INTEGRATION_ISOLATED_STACK'];
    if (isolated === '1') {
      expect(projectDatabaseUrl('postgresql://audit:p@postgres:5432/audit_logs_test')).toBeDefined();
      expect(projectDatabaseUrl('postgresql://audit:p@127.0.0.1:5433/audit_logs')).toBeUndefined();
    } else if (isolated === 'host') {
      expect(
        projectDatabaseUrl('postgresql://audit:p@127.0.0.1:15433/audit_logs_test'),
      ).toBeDefined();
      expect(projectDatabaseUrl('postgresql://audit:p@127.0.0.1:5433/audit_logs')).toBeUndefined();
    } else {
      expect(projectDatabaseUrl('postgresql://audit:p@127.0.0.1:5432/audit_logs')).toBeUndefined();
      expect(projectDatabaseUrl('postgresql://audit:p@127.0.0.1:5433/other')).toBeUndefined();
      expect(projectDatabaseUrl('postgresql://audit:p@192.0.2.5:5433/audit_logs')).toBeUndefined();
      expect(projectDatabaseUrl('postgresql://audit:p@127.0.0.1:5433/audit_logs')).toBeDefined();
    }
  });

  it('rolls back a failed migration transaction without dropping existing data', async () => {
    const client = await pool.connect();
    const schema = `audit_migration_test_${uuid().replace(/-/g, '')}`;
    const sentinelEventId = uuid();
    try {
      await client.query(
        `INSERT INTO audit_events ("eventId", "producerId", "contentHash", "schemaVersion", "event")
         VALUES ($1::uuid, $2, $3, '1.0', '{}'::jsonb)
         ON CONFLICT ("eventId") DO NOTHING`,
        [sentinelEventId, `migration-sentinel-${uuid()}`, Buffer.alloc(32, 3)],
      );
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET LOCAL search_path TO "${schema}", public`);
      await client.query(readFileSync(resolve(process.cwd(), migrationPath), 'utf8'));

      await expect(client.query('SELECT 1/0')).rejects.toMatchObject({ code: '22012' });
      await client.query('ROLLBACK');

      const sentinel = await client.query(
        'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
        [sentinelEventId],
      );
      expect(sentinel.rowCount).toBe(1);

      const schemaExists = await client.query(
        'SELECT 1 FROM information_schema.schemata WHERE schema_name = $1',
        [schema],
      );
      expect(schemaExists.rowCount).toBe(0);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  it('does not create the deferred audit_archiver role', async () => {
    const role = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = 'audit_archiver'");
    expect(role.rowCount).toBe(0);
  });
});
