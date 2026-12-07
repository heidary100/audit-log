import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { PgPoolService } from './pg-pool.service.js';

/**
 * PrismaClient wired through the @prisma/adapter-pg driver adapter
 * (Prisma 7 requirement) and the shared pg pool. The pool is owned by
 * PgPoolService and disposed there; the adapter must not dispose it.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(pgPool: PgPoolService) {
    super({
      adapter: new PrismaPg(pgPool.pool, { disposeExternalPool: false }),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
