import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { Public } from '../http/public-route.js';
import { AuthenticationError, AuthenticationUnavailableError } from './errors.js';
import { BearerAuthGuard } from './bearer-auth.guard.js';
import { OIDC_TOKEN_VERIFIER } from './tokens.js';
import type { QueryMetrics } from '../http/query-metrics.js';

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

function metrics(): QueryMetrics {
  return {
    recordRequest: vi.fn(),
    recordAuthFailure: vi.fn(),
    recordGuardRejection: vi.fn(),
    recordRateLimited: vi.fn(),
  };
}

function guardWith(verify: (token: string) => Promise<{ subject: string; roles: string[] }>) {
  return new BearerAuthGuard({ verify }, metrics(), new Reflector());
}

describe('BearerAuthGuard', () => {
  it('skips explicitly public handlers without invoking the verifier', async () => {
    const verify = vi.fn();
    const guard = new BearerAuthGuard({ verify }, metrics(), new Reflector());
    await expect(
      guard.canActivate(publicContext({ path: '/health/live', headers: {} })),
    ).resolves.toBe(true);
    expect(verify).not.toHaveBeenCalled();
  });

  it.each(['/health/live', '/metrics'])(
    'does not treat an unmarked %s path as public',
    async (path) => {
      const guard = guardWith(vi.fn());
      await expect(guard.canActivate(context({ path, headers: {} }))).rejects.toMatchObject({
        status: 401,
      });
    },
  );

  it('falls back to originalUrl for metrics when path is absent', async () => {
    const guard = guardWith(vi.fn());
    await expect(
      guard.canActivate(
        context({ path: undefined, originalUrl: '/v1/events', headers: {} }),
      ),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('attaches only subject and roles on success', async () => {
    const request = { path: '/v1/events', headers: { authorization: 'Bearer abc' } };
    const guard = guardWith(async () => ({ subject: 'user-1', roles: ['audit.read'] }));
    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(request).toHaveProperty('principal', { subject: 'user-1', roles: ['audit.read'] });
  });

  it('maps authentication errors to 401', async () => {
    const guard = guardWith(async () => {
      throw new AuthenticationError('invalid_token', 'bad');
    });
    await expect(
      guard.canActivate(context({ path: '/v1/events', headers: { authorization: 'Bearer abc' } })),
    ).rejects.toMatchObject({ status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
  });

  it('maps a missing token to 401', async () => {
    const guard = guardWith(vi.fn());
    await expect(
      guard.canActivate(context({ path: '/v1/events', headers: {} })),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('maps an unavailable key set to 503 and records the bounded failure', async () => {
    const m = metrics();
    const guard = new BearerAuthGuard(
      {
        async verify() {
          throw new AuthenticationUnavailableError();
        },
      },
      m,
      new Reflector(),
    );
    await expect(
      guard.canActivate(context({ path: '/v1/events', headers: { authorization: 'Bearer abc' } })),
    ).rejects.toMatchObject({ status: 503 });
    expect(m.recordAuthFailure).toHaveBeenCalledWith('jwks_unavailable');
    expect(m.recordGuardRejection).toHaveBeenCalledWith('events', 503);
  });

  it('rethrows unexpected errors', async () => {
    const guard = guardWith(async () => {
      throw new Error('unexpected');
    });
    await expect(
      guard.canActivate(context({ path: '/v1/events', headers: { authorization: 'Bearer abc' } })),
    ).rejects.toThrow('unexpected');
  });

  it('uses the injected verifier token', () => {
    expect(typeof OIDC_TOKEN_VERIFIER).toBe('symbol');
  });
});
