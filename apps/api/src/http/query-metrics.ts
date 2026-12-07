import type { AuthFailureReason } from '../auth/errors.js';
import {
  authFailuresTotal,
  queryDurationSeconds,
  queryRateLimitedTotal,
  queryRequestsTotal,
  type QueryResource,
} from '../metrics/metrics.registry.js';
import { normalizePathname } from './route-conventions.js';

export const QUERY_METRICS = Symbol('QUERY_METRICS');

export interface QueryMetrics {
  recordRequest(resource: QueryResource, status: number, durationSeconds: number): void;
  recordGuardRejection(resource: QueryResource, status: number): void;
  recordAuthFailure(reason: AuthFailureReason): void;
  recordRateLimited(): void;
}

/**
 * Map a pathname to one of the bounded query resources. Values are never
 * taken from path parameters or query strings.
 */
export function queryResourceForPath(path: string | undefined): QueryResource {
  const pathname = normalizePathname(path);
  if (pathname === '/v1/events') {
    return 'events';
  }
  if (/^\/v1\/events\/[^/]+$/.test(pathname)) {
    return 'event';
  }
  if (/^\/v1\/producers\/[^/]+\/batches\/[^/]+$/.test(pathname)) {
    return 'batch';
  }
  return 'unknown';
}

export class PrometheusQueryMetrics implements QueryMetrics {
  recordRequest(resource: QueryResource, status: number, durationSeconds: number): void {
    const outcome = status >= 200 && status < 300 ? 'success' : 'error';
    queryRequestsTotal.inc({ resource, status: String(status), outcome });
    queryDurationSeconds.observe({ resource }, durationSeconds);
  }

  recordGuardRejection(resource: QueryResource, status: number): void {
    queryRequestsTotal.inc({ resource, status: String(status), outcome: 'error' });
  }

  recordAuthFailure(reason: AuthFailureReason): void {
    authFailuresTotal.inc({ reason });
  }

  recordRateLimited(): void {
    queryRateLimitedTotal.inc();
  }
}
