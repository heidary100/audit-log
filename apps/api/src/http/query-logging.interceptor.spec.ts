import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { NestSafeLogger } from '../observability/safe-logger.js';
import { ProblemDetailsException } from './problem-details.js';
import { QueryLoggingInterceptor } from './query-logging.interceptor.js';
import type { QueryMetrics } from './query-metrics.js';

interface CapturedLog {
  method: string;
  route: string;
  status: number;
  durationMs: number;
}

function context(
  request: Record<string, unknown>,
  statusCode = 200,
): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ statusCode }),
    }),
  } as unknown as ExecutionContext;
}

function setup(): {
  interceptor: QueryLoggingInterceptor;
  metrics: QueryMetrics;
  logs: CapturedLog[];
} {
  const logs: CapturedLog[] = [];
  const metrics: QueryMetrics = {
    recordRequest: vi.fn(),
    recordAuthFailure: vi.fn(),
    recordGuardRejection: vi.fn(),
    recordRateLimited: vi.fn(),
  };
  const logger = {
    query: (log: CapturedLog) => logs.push(log),
  } as unknown as NestSafeLogger;
  return { interceptor: new QueryLoggingInterceptor(metrics, logger), metrics, logs };
}

describe('QueryLoggingInterceptor', () => {
  it('records resource/status/duration and logs only the safe fields', async () => {
    const { interceptor, metrics, logs } = setup();
    const handler: CallHandler = { handle: () => of('response-body') };
    await firstValueFrom(
      interceptor.intercept(
        context({ method: 'GET', path: '/v1/events', route: { path: '/v1/events' } }),
        handler,
      ),
    );

    expect(metrics.recordRequest).toHaveBeenCalledWith(
      'events',
      200,
      expect.any(Number),
    );
    expect(logs[0]).toEqual({
      method: 'GET',
      route: '/v1/events',
      status: 200,
      durationMs: expect.any(Number),
    });
    expect(JSON.stringify(logs[0])).not.toContain('response-body');
    expect(JSON.stringify(logs[0])).not.toContain('Bearer');
  });

  it('omits a query string from the logged route and falls back when no route exists', async () => {
    const { interceptor, logs } = setup();
    const handler: CallHandler = { handle: () => of(undefined) };
    await firstValueFrom(
      interceptor.intercept(
        context({ method: 'GET', originalUrl: '/v1/events?producerId=secret', route: undefined }),
        handler,
      ),
    );
    expect(logs[0]?.route).toBe('unknown');
    expect(JSON.stringify(logs[0])).not.toContain('secret');
  });

  it('records error statuses and rethrows the failure', async () => {
    const { interceptor, metrics } = setup();
    const handler: CallHandler = {
      handle: () => throwError(() => new HttpException('secret', 403)),
    };
    await expect(
      firstValueFrom(
        interceptor.intercept(
          context({ method: 'GET', path: '/v1/events', route: { path: '/v1/events' } }),
          handler,
        ),
      ),
    ).rejects.toBeInstanceOf(HttpException);
    expect(metrics.recordRequest).toHaveBeenCalledWith('events', 403, expect.any(Number));
  });

  it('maps problem details and unexpected errors to their statuses', async () => {
    const { interceptor, metrics } = setup();
    const problem: CallHandler = {
      handle: () => throwError(() => new ProblemDetailsException(429, { detail: 'slow down' })),
    };
    await expect(
      firstValueFrom(
        interceptor.intercept(context({ method: 'GET', path: '/v1' }), problem),
      ),
    ).rejects.toBeInstanceOf(ProblemDetailsException);
    expect(metrics.recordRequest).toHaveBeenCalledWith('unknown', 429, expect.any(Number));

    const unexpected: CallHandler = { handle: () => throwError(() => new Error('boom')) };
    await expect(
      firstValueFrom(
        interceptor.intercept(context({ method: 'GET', path: '/v1' }), unexpected),
      ),
    ).rejects.toThrow('boom');
    expect(metrics.recordRequest).toHaveBeenCalledWith('unknown', 500, expect.any(Number));
  });

  it('skips operational paths entirely', async () => {
    const { interceptor, metrics, logs } = setup();
    const handler: CallHandler = { handle: () => of(undefined) };
    await firstValueFrom(
      interceptor.intercept(context({ method: 'GET', path: '/health/live' }), handler),
    );
    expect(metrics.recordRequest).not.toHaveBeenCalled();
    expect(logs).toEqual([]);
  });

  it('uses the default method and response status when unavailable', async () => {
    const { interceptor, logs } = setup();
    const handler: CallHandler = { handle: () => of(undefined) };
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ path: '/v1/events', route: { path: '/v1/events' } }),
        getResponse: () => ({}),
      }),
    } as unknown as ExecutionContext;
    await firstValueFrom(interceptor.intercept(host, handler));
    expect(logs[0]).toMatchObject({ method: 'UNKNOWN', status: 200 });
  });
});
