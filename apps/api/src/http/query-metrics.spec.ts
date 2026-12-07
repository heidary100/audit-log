/**
 * C-12/O2: query metrics use bounded category labels only and are never an
 * accountability audit trail.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  authFailuresTotal,
  queryDurationSeconds,
  queryRateLimitedTotal,
  queryRequestsTotal,
} from '../metrics/metrics.registry.js';
import {
  PrometheusQueryMetrics,
  queryResourceForPath,
} from './query-metrics.js';

describe('queryResourceForPath', () => {
  it.each([
    ['/v1/events', 'events'],
    ['/v1/events/7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c', 'event'],
    ['/v1/producers/admin-console/batches/0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a', 'batch'],
    ['/v1/unknown', 'unknown'],
    ['/health/live', 'unknown'],
    [undefined, 'unknown'],
  ])('maps %s to %s', (path, expected) => {
    expect(queryResourceForPath(path)).toBe(expected);
  });

  it('ignores query-string values when choosing a resource', () => {
    expect(queryResourceForPath('/v1/events?producerId=secret-value')).toBe('events');
  });
});

describe('PrometheusQueryMetrics', () => {
  it('records bounded request labels and duration', () => {
    const counter = vi.spyOn(queryRequestsTotal, 'inc');
    const histogram = vi.spyOn(queryDurationSeconds, 'observe');
    const metrics = new PrometheusQueryMetrics();

    metrics.recordRequest('events', 200, 0.01);
    metrics.recordRequest('events', 500, 0.02);

    expect(counter).toHaveBeenCalledWith(
      { resource: 'events', status: '200', outcome: 'success' },
    );
    expect(counter).toHaveBeenCalledWith(
      { resource: 'events', status: '500', outcome: 'error' },
    );
    expect(histogram).toHaveBeenCalledWith({ resource: 'events' }, 0.01);
    counter.mockRestore();
    histogram.mockRestore();
  });

  it('records authentication-failure and rate-limit categories', () => {
    const failures = vi.spyOn(authFailuresTotal, 'inc');
    const limited = vi.spyOn(queryRateLimitedTotal, 'inc');
    const metrics = new PrometheusQueryMetrics();

    metrics.recordAuthFailure('invalid_token');
    metrics.recordRateLimited();

    expect(failures).toHaveBeenCalledWith({ reason: 'invalid_token' });
    expect(limited).toHaveBeenCalledOnce();
    failures.mockRestore();
    limited.mockRestore();
  });

  it('records guard rejections in the bounded request counter', () => {
    const counter = vi.spyOn(queryRequestsTotal, 'inc');
    const metrics = new PrometheusQueryMetrics();
    metrics.recordGuardRejection('events', 401);
    metrics.recordGuardRejection('batch', 403);
    metrics.recordGuardRejection('unknown', 429);
    expect(counter).toHaveBeenCalledWith({
      resource: 'events',
      status: '401',
      outcome: 'error',
    });
    expect(counter).toHaveBeenCalledWith({
      resource: 'batch',
      status: '403',
      outcome: 'error',
    });
    expect(counter).toHaveBeenCalledWith({
      resource: 'unknown',
      status: '429',
      outcome: 'error',
    });
    counter.mockRestore();
  });
});
