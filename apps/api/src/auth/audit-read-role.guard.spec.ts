import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { Public } from '../http/public-route.js';
import { createAuditReadPolicy, type AuditReadPolicy } from './audit-read-policy.js';
import { AuditReadRoleGuard } from './audit-read-role.guard.js';

class PrivateController {
  handler(): void {}
}

class PublicController {
  @Public()
  handler(): void {}
}

function context(
  request: Record<string, unknown>,
  handler: (...args: never[]) => unknown = PrivateController.prototype.handler,
  controller: new (...args: never[]) => unknown = PrivateController,
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handler,
    getClass: () => controller,
  } as unknown as ExecutionContext;
}

function publicContext(request: Record<string, unknown>): ExecutionContext {
  return context(request, PublicController.prototype.handler, PublicController);
}

function guard(
  roleName = 'audit.read',
  readScope: AppEnv['AUDIT_READ_SCOPE'] = 'global',
  policy?: AuditReadPolicy,
): AuditReadRoleGuard {
  return new AuditReadRoleGuard(
    {
      get: (key: keyof AppEnv) => (key === 'AUDIT_READ_SCOPE' ? readScope : roleName),
    } as unknown as ConfigService<AppEnv, true>,
    metrics(),
    new Reflector(),
    policy,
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
  it('skips explicitly public handlers', () => {
    expect(guard().canActivate(publicContext({ path: '/metrics' }))).toBe(true);
  });

  it.each(['/health/live', '/metrics'])(
    'does not treat an unmarked %s path as public',
    (path) => {
      expect(() => guard().canActivate(context({ path }))).toThrow(
        expect.objectContaining({ status: 403 }),
      );
    },
  );

  it('falls back to originalUrl for metrics when path is absent', () => {
    expect(
      guard().canActivate(
        context({
          path: undefined,
          originalUrl: '/v1/events',
          principal: { subject: 'u', roles: ['audit.read'] },
        }),
      ),
    ).toBe(true);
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

  it('refuses access when no approved scope is configured', () => {
    expect(() =>
      guard('audit.read', null as unknown as AppEnv['AUDIT_READ_SCOPE']).canActivate(
        context({ path: '/v1/events', principal: { subject: 'u', roles: ['audit.read'] } }),
      ),
    ).toThrow(expect.objectContaining({ status: 403 }));
  });

  it('grants scoped access with resolved producerIds and denies unmapped roles', () => {
    const policy = createAuditReadPolicy({
      version: 1,
      roleMappings: [{ role: 'audit.pilot-a.read', allowedProducerIds: ['pilot-a'] }],
    });

    const allowedReq: Record<string, unknown> = {
      path: '/v1/events',
      principal: { subject: 'u', roles: ['audit.pilot-a.read'] },
    };
    expect(guard('audit.read', 'scoped', policy).canActivate(context(allowedReq))).toBe(true);
    expect(allowedReq['auditReadScope']).toEqual({
      mode: 'scoped',
      allowedProducerIds: ['pilot-a'],
    });

    expect(() =>
      guard('audit.read', 'scoped', policy).canActivate(
        context({ path: '/v1/events', principal: { subject: 'u', roles: ['audit.other.read'] } }),
      ),
    ).toThrow(expect.objectContaining({ status: 403 }));

    expect(() =>
      guard('audit.read', 'scoped', policy).canActivate(context({ path: '/v1/events' })),
    ).toThrow(expect.objectContaining({ status: 403 }));

    expect(() =>
      guard('audit.read', 'scoped', undefined).canActivate(
        context({ path: '/v1/events', principal: { subject: 'u', roles: ['audit.pilot-a.read'] } }),
      ),
    ).toThrow(expect.objectContaining({ status: 403 }));
  });
});
