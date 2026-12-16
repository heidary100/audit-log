import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import type { AppEnv } from '../config/env.validation.js';
import { buildPgRuntimeTimeoutOptions } from '../config/transaction-timeout.js';

/**
 * One shared PostgreSQL pool for Prisma and the raw-SQL ingestion
 * repositories. It uses the restricted runtime `DATABASE_URL` only and is
 * closed once on shutdown.
 */
@Injectable()
export class PgPoolService implements OnModuleDestroy {
  readonly pool: Pool;

  constructor(config: ConfigService<AppEnv, true>) {
    this.pool = new Pool({
      connectionString: config.get('DATABASE_URL', { infer: true }),
      options: buildPgRuntimeTimeoutOptions(
        config.get('INGEST_TRANSACTION_TIMEOUT_MS', { infer: true }),
      ),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
