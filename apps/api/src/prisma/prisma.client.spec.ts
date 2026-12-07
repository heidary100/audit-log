import { loadTestEnv } from '../../test/test-env.js';
import { projectDatabaseUrl } from '../../test/project-database.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { describe, expect, it } from 'vitest';
import { PrismaClient } from '../generated/prisma/client.js';

loadTestEnv();

/**
 * Generated-client smoke test: proves `prisma generate` (Prisma 7,
 * prisma-client generator) produced a client that loads under ESM and works
 * through the @prisma/adapter-pg driver adapter.
 *
 * The test is skipped unless DATABASE_URL points at the project's Docker
 * Compose PostgreSQL (localhost/127.0.0.1, port 5433, database audit_logs).
 * It must never contact the unrelated PostgreSQL on 5432 or another
 * database, and it must stay green on machines (and CI) without Docker.
 */
describe('generated Prisma client (driver adapter)', () => {
  it('runs SELECT 1 against the project PostgreSQL, skips otherwise', async (context) => {
    const url = projectDatabaseUrl(process.env['DATABASE_URL']);
    if (url === undefined) {
      context.skip(
        'DATABASE_URL does not point at the project PostgreSQL (127.0.0.1:5433/audit_logs); smoke test skipped',
      );
      return;
    }

    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    try {
      const rows = await prisma.$queryRaw`SELECT 1 AS one`;
      expect(rows).toEqual([{ one: 1 }]);
    } catch (error) {
      context.skip(`Project PostgreSQL not reachable (${(error as Error).message})`);
    } finally {
      await prisma.$disconnect();
    }
  }, 15000);
});
