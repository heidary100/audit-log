import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { PgPoolService } from './pg-pool.service.js';

function configService(url: string, timeoutMs = 25_000): ConfigService<AppEnv, true> {
  return new ConfigService<AppEnv, true>({
    DATABASE_URL: url,
    INGEST_TRANSACTION_TIMEOUT_MS: timeoutMs,
  } as unknown as AppEnv);
}

describe('PgPoolService', () => {
  it('creates one pool from the restricted runtime URL with timeout options', () => {
    const service = new PgPoolService(
      configService('postgresql://audit_app:p@127.0.0.1:5433/audit_logs', 25_000),
    );
    expect(service.pool).toBeDefined();
    expect(service.pool.totalCount).toBe(0);
    expect(service.pool.options.options).toBe(
      '-c statement_timeout=25000ms -c idle_in_transaction_session_timeout=25000ms',
    );
  });

  it('closes the pool on module destroy', async () => {
    const service = new PgPoolService(
      configService('postgresql://audit_app:p@127.0.0.1:5433/audit_logs'),
    );
    const end = vi.spyOn(service.pool, 'end').mockResolvedValue(undefined);
    await service.onModuleDestroy();
    expect(end).toHaveBeenCalledOnce();
  });
});
