import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../config/env.validation.js';
import { validateCursorKeyConfig } from '../config/cursor-key.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CursorCodec } from './cursor.js';
import { BatchQueryService, type BatchQueryConfig } from './batch-query.service.js';
import { BatchesController } from './batches.controller.js';
import { EventQueryService } from './event-query.service.js';
import { EventsController } from './events.controller.js';
import { QUERY_DB } from './query.tokens.js';
import { PrismaQueryDatabase } from './sql-database.js';

export const EVENT_QUERY_CONFIG = 'EVENT_QUERY_CONFIG';
export const BATCH_QUERY_CONFIG = 'BATCH_QUERY_CONFIG';

/** Build the cursor codec from the already-validated runtime environment. */
export function buildCursorCodec(config: ConfigService<AppEnv, true>): CursorCodec {
  return new CursorCodec({
    keys: validateCursorKeyConfig({
      activeKey: config.get('AUDIT_CURSOR_HMAC_KEY', { infer: true }),
      activeKeyId: config.get('AUDIT_CURSOR_ACTIVE_KEY_ID', { infer: true }),
      previousKey: config.get('AUDIT_CURSOR_PREVIOUS_HMAC_KEY', { infer: true }) ?? '',
      previousKeyId: config.get('AUDIT_CURSOR_PREVIOUS_KEY_ID', { infer: true }) ?? '',
    }),
    ttlSeconds: config.get('AUDIT_CURSOR_TTL_SECONDS', { infer: true }),
  });
}

export function buildEventQueryConfig(config: ConfigService<AppEnv, true>): {
  visibilityLagSeconds: number;
  requireExplicitScope: boolean;
} {
  return {
    visibilityLagSeconds: config.get('INGEST_VISIBILITY_LAG_SECONDS', { infer: true }),
    requireExplicitScope: config.get('AUDIT_READ_SCOPE', { infer: true }) === 'scoped',
  };
}

export function buildBatchQueryConfig(config: ConfigService<AppEnv, true>): BatchQueryConfig {
  return {
    staleAfterSeconds: config.get('BATCH_STALE_AFTER_SECONDS', { infer: true }),
    requireExplicitScope: config.get('AUDIT_READ_SCOPE', { infer: true }) === 'scoped',
  };
}

@Module({
  controllers: [EventsController, BatchesController],
  providers: [
    EventQueryService,
    BatchQueryService,
    {
      provide: QUERY_DB,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService): PrismaQueryDatabase =>
        new PrismaQueryDatabase(prisma),
    },
    {
      provide: CursorCodec,
      inject: [ConfigService],
      useFactory: buildCursorCodec,
    },
    {
      provide: EVENT_QUERY_CONFIG,
      inject: [ConfigService],
      useFactory: buildEventQueryConfig,
    },
    {
      provide: BATCH_QUERY_CONFIG,
      inject: [ConfigService],
      useFactory: buildBatchQueryConfig,
    },
  ],
})
export class QueryModule {}
