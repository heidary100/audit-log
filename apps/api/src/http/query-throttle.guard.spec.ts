import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { FixedWindowRateLimiter } from './rate-limiter.js';
import { QueryThrottleGuard } from './query-throttle.guard.js';
import type { QueryMetrics } from './query-metrics.js';

function context(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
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
  return new QueryThrottleGuard(limiter(check), metrics());
}

describe('QueryThrottleGuard', () => {
  it('skips unversioned paths', () => {
    const check = vi.fn();
    const guard = guardWith(check);
    expect(guard.canActivate(context({ path: '/metrics' }))).toBe(true);
    expect(check).not.toHaveBeenCalled();
  });

  it('falls back to originalUrl for the path check', () => {
    const check = vi.fn();
    const guard = guardWith(check);
    expect(guard.canActivate(context({ path: undefined, originalUrl: '/metrics' }))).toBe(true);
    expect(check).not.toHaveBeenCalled();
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
    );
    expect(() =>
      guard.canActivate(context({ path: '/v1/events', ip: '127.0.0.1' })),
    ).toThrow(expect.objectContaining({ status: 429, headers: { 'Retry-After': '12' } }));
    expect(m.recordRateLimited).toHaveBeenCalledOnce();
  });
});
