import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { AuditReadRoleGuard } from './audit-read-role.guard.js';

function context(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function guard(
  roleName = 'audit.read',
  readScope: AppEnv['AUDIT_READ_SCOPE'] = 'global',
): AuditReadRoleGuard {
  return new AuditReadRoleGuard(
    {
      get: (key: keyof AppEnv) => (key === 'AUDIT_READ_SCOPE' ? readScope : roleName),
    } as unknown as ConfigService<AppEnv, true>,
    metrics(),
  );
}

function metrics(): import('../http/query-metrics.js').QueryMetrics {
  return {
    recordRequest: vi.fn(),
    recordGuardRejection: vi.fn(),
    recordAuthFailure: vi.fn(),
    recordRateLimited: vi.fn(),
  };
}

describe('AuditReadRoleGuard', () => {
  it('skips unversioned paths', () => {
    expect(guard().canActivate(context({ path: '/metrics' }))).toBe(true);
  });

  it('falls back to originalUrl for the path check', () => {
    expect(guard().canActivate(context({ path: undefined, originalUrl: '/metrics' }))).toBe(true);
  });

  it('allows a principal carrying the configured role', () => {
    expect(
      guard().canActivate(
        context({ path: '/v1/events', principal: { subject: 'u', roles: ['audit.read'] } }),
      ),
    ).toBe(true);
  });

  it('rejects a missing principal or a missing role with 403', () => {
    expect(() => guard().canActivate(context({ path: '/v1/events' }))).toThrow(
      expect.objectContaining({ status: 403 }),
    );
    expect(() =>
      guard().canActivate(context({ path: '/v1/events', principal: { subject: 'u', roles: [] } })),
    ).toThrow(expect.objectContaining({ status: 403 }));
  });

  it('uses the configured role name', () => {
    expect(
      guard('ops.audit').canActivate(
        context({ path: '/v1/events', principal: { subject: 'u', roles: ['ops.audit'] } }),
      ),
    ).toBe(true);
  });

  it('refuses access when no approved global scope is configured', () => {
    expect(() =>
      guard('audit.read', null as unknown as AppEnv['AUDIT_READ_SCOPE']).canActivate(
        context({ path: '/v1/events', principal: { subject: 'u', roles: ['audit.read'] } }),
      ),
    ).toThrow(expect.objectContaining({ status: 403 }));
  });
});
