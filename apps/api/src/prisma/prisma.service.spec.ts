import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { PrismaService } from './prisma.service.js';

function configService(url: string): ConfigService<AppEnv, true> {
  return new ConfigService<AppEnv, true>({ DATABASE_URL: url } as unknown as AppEnv);
}

describe('PrismaService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('constructs a PrismaClient through the pg driver adapter using DATABASE_URL', () => {
    const prisma = new PrismaService(
      configService('postgresql://audit:audit@127.0.0.1:5433/audit_logs'),
    );
    // The generated PrismaClient is a Proxy, so instanceof/deep-equality
    // checks are avoided; assert the client surface instead.
    expect(prisma.$queryRaw).toBeTypeOf('function');
    expect(prisma.$disconnect).toBeTypeOf('function');
  });

  it('disconnects the client on module destroy', async () => {
    const prisma = new PrismaService(
      configService('postgresql://audit:audit@127.0.0.1:5433/audit_logs'),
    );
    const disconnect = vi.spyOn(prisma, '$disconnect').mockResolvedValue(undefined);
    await prisma.onModuleDestroy();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
