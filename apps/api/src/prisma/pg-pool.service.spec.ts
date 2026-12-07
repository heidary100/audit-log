import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { PgPoolService } from './pg-pool.service.js';

function configService(url: string): ConfigService<AppEnv, true> {
  return new ConfigService<AppEnv, true>({ DATABASE_URL: url } as unknown as AppEnv);
}

describe('PgPoolService', () => {
  it('creates one pool from the restricted runtime URL', () => {
    const service = new PgPoolService(
      configService('postgresql://audit_app:p@127.0.0.1:5433/audit_logs'),
    );
    expect(service.pool).toBeDefined();
    expect(service.pool.totalCount).toBe(0);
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
