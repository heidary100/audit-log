import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { tooManyRequests } from './problem-details.js';
import { isPublicRoute } from './public-route.js';
import type { FixedWindowRateLimiter } from './rate-limiter.js';
import { QUERY_METRICS, queryResourceForPath, type QueryMetrics } from './query-metrics.js';
import { QUERY_RATE_LIMITER } from './tokens.js';

function remoteAddress(request: Request): string {
  if (request.ip !== undefined && request.ip !== '') {
    return request.ip;
  }
  return request.socket.remoteAddress ?? 'unknown';
}

/**
 * Pre-authentication fixed-window throttle for `/v1`. A 429 is returned
 * before token validation; health and metrics are never throttled. There is
 * no distributed/multi-replica claim.
 */
@Injectable()
export class QueryThrottleGuard implements CanActivate {
  constructor(
    @Inject(QUERY_RATE_LIMITER)
    private readonly limiter: FixedWindowRateLimiter,
    @Inject(QUERY_METRICS)
    private readonly metrics: QueryMetrics,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    // Default-deny: only explicitly marked public handlers bypass the throttle.
    if (isPublicRoute(this.reflector, context)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const path = request.path ?? request.originalUrl;
    const decision = this.limiter.check(remoteAddress(request));
    if (!decision.allowed) {
      this.metrics.recordRateLimited();
      this.metrics.recordGuardRejection(queryResourceForPath(path), 429);
      throw tooManyRequests(decision.retryAfterSeconds);
    }
    return true;
  }
}
