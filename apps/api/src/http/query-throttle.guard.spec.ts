import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { Public } from './public-route.js';
import type { FixedWindowRateLimiter } from './rate-limiter.js';
import { QueryThrottleGuard } from './query-throttle.guard.js';
import type { QueryMetrics } from './query-metrics.js';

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

function limiter(check: (key: string) => { allowed: boolean; retryAfterSeconds: number }) {
  return { check } as unknown as FixedWindowRateLimiter;
}

function guardWith(
  check: (key: string) => { allowed: boolean; retryAfterSeconds: number },
): QueryThrottleGuard {
  return new QueryThrottleGuard(limiter(check), metrics(), new Reflector());
}

describe('QueryThrottleGuard', () => {
  it('skips explicitly public handlers', () => {
    const check = vi.fn();
    const guard = guardWith(check);
    expect(guard.canActivate(publicContext({ path: '/health/live' }))).toBe(true);
    expect(check).not.toHaveBeenCalled();
  });

  it('does not treat an unmarked /health/live path as public', () => {
    const check = vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 }));
    const guard = guardWith(check);
    expect(
      guard.canActivate(context({ path: '/health/live', ip: '127.0.0.1' })),
    ).toBe(true);
    expect(check).toHaveBeenCalledWith('127.0.0.1');
  });

  it('falls back to originalUrl for metrics when path is absent', () => {
    const check = vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 }));
    const guard = guardWith(check);
    expect(
      guard.canActivate(
        context({ path: undefined, originalUrl: '/v1/events', ip: '127.0.0.1' }),
      ),
    ).toBe(true);
    expect(check).toHaveBeenCalledWith('127.0.0.1');
  });

  it('keys by the direct peer address and allows within the limit', () => {
    const check = vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 }));
    const guard = guardWith(check);
    expect(guard.canActivate(context({ path: '/v1/events', ip: '127.0.0.1' }))).toBe(true);
    expect(check).toHaveBeenCalledWith('127.0.0.1');
  });

  it('falls back to the socket address', () => {
    const check = vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 }));
    const guard = guardWith(check);
    guard.canActivate(context({ path: '/v1/events', socket: { remoteAddress: '::1' } }));
    expect(check).toHaveBeenCalledWith('::1');
  });

  it('uses the socket address when ip is undefined', () => {
    const check = vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 }));
    const guard = guardWith(check);
    guard.canActivate(
      context({ path: '/v1/events', ip: undefined, socket: { remoteAddress: '::2' } }),
    );
    expect(check).toHaveBeenCalledWith('::2');
  });

  it('uses an unknown key when no address is available', () => {
    const check = vi.fn(() => ({ allowed: true, retryAfterSeconds: 0 }));
    const guard = guardWith(check);
    guard.canActivate(context({ path: '/v1/events', ip: '', socket: {} }));
    expect(check).toHaveBeenCalledWith('unknown');
  });

  it('rejects over-limit traffic with 429 and Retry-After', () => {
    const m = metrics();
    const guard = new QueryThrottleGuard(
      limiter(() => ({ allowed: false, retryAfterSeconds: 12 })),
      m,
      new Reflector(),
    );
    expect(() =>
      guard.canActivate(context({ path: '/v1/events', ip: '127.0.0.1' })),
    ).toThrow(expect.objectContaining({ status: 429, headers: { 'Retry-After': '12' } }));
    expect(m.recordRateLimited).toHaveBeenCalledOnce();
  });
});
