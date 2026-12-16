import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/config/env.validation.js';
import { PgPoolService } from '../../src/prisma/pg-pool.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { appUrl, integrationEnabled } from './helpers.js';

const enabled = integrationEnabled && appUrl !== undefined;

describe.skipIf(!enabled)('shared pg pool + Prisma adapter', () => {
  let pool: PgPoolService;
  let prisma: PrismaService;

  beforeAll(() => {
    const config = new ConfigService<AppEnv, true>({
      DATABASE_URL: appUrl as string,
      INGEST_TRANSACTION_TIMEOUT_MS: 25_000,
    } as unknown as AppEnv);
    pool = new PgPoolService(config);
    prisma = new PrismaService(pool);
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
    await pool.onModuleDestroy();
  });

  it('runs a raw query through the generated Prisma client', async () => {
    const rows = await prisma.$queryRaw<{ one: number }[]>`SELECT 1::int AS one`;
    expect(rows).toEqual([{ one: 1 }]);
  });
});
