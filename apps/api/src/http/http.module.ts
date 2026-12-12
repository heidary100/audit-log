import {
  Module,
  RequestMethod,
  type MiddlewareConsumer,
  type NestModule,
  type Provider,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, HttpAdapterHost } from '@nestjs/core';
import { AuditReadRoleGuard } from '../auth/audit-read-role.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { BearerAuthGuard } from '../auth/bearer-auth.guard.js';
import { SystemClock, type Clock } from '../common/clock.js';
import type { AppEnv } from '../config/env.validation.js';
import { NestSafeLogger } from '../observability/safe-logger.js';
import { CanonicalPathMiddleware } from './canonical-path.middleware.js';
import { V1ProblemFilter } from './problem.filter.js';
import { QueryLoggingInterceptor } from './query-logging.interceptor.js';
import {
  PrometheusQueryMetrics,
  QUERY_METRICS,
} from './query-metrics.js';
import { QueryThrottleGuard } from './query-throttle.guard.js';
import { FixedWindowRateLimiter } from './rate-limiter.js';
import { ResponseHeadersMiddleware } from './response-headers.middleware.js';
import { CLOCK, QUERY_RATE_LIMITER } from './tokens.js';
import { V1CatchAllController } from './v1-catch-all.controller.js';

const globalGuards: Provider[] = [
  // Order matters: throttle -> authentication (401) -> authorization (403).
  { provide: APP_GUARD, useExisting: QueryThrottleGuard },
  { provide: APP_GUARD, useExisting: BearerAuthGuard },
  { provide: APP_GUARD, useExisting: AuditReadRoleGuard },
];

/**
 * `/v1` HTTP foundation: catch-all route, problem-details filter, response
 * hardening and the ordered throttle/auth/role guards. Health and metrics
 * handlers are explicitly `@Public()`; every other handler is protected by
 * default, regardless of its path.
 */
@Module({
  imports: [AuthModule],
  controllers: [V1CatchAllController],
  providers: [
    QueryThrottleGuard,
    BearerAuthGuard,
    AuditReadRoleGuard,
    ...globalGuards,
    { provide: QUERY_METRICS, useClass: PrometheusQueryMetrics },
    NestSafeLogger,
    QueryLoggingInterceptor,
    { provide: APP_INTERCEPTOR, useExisting: QueryLoggingInterceptor },
    { provide: CLOCK, useClass: SystemClock },
    {
      provide: QUERY_RATE_LIMITER,
      inject: [ConfigService, CLOCK],
      useFactory: (config: ConfigService<AppEnv, true>, clock: Clock): FixedWindowRateLimiter =>
        new FixedWindowRateLimiter(
          {
            windowSeconds: config.get('QUERY_RATE_LIMIT_WINDOW_SECONDS', { infer: true }),
            maxRequests: config.get('QUERY_RATE_LIMIT_MAX_REQUESTS', { infer: true }),
            maxKeys: config.get('QUERY_RATE_LIMIT_MAX_KEYS', { infer: true }),
          },
          clock,
        ),
    },
    {
      provide: APP_FILTER,
      inject: [HttpAdapterHost],
      useFactory: (adapterHost: HttpAdapterHost): V1ProblemFilter =>
        new V1ProblemFilter(adapterHost),
    },
    CanonicalPathMiddleware,
    ResponseHeadersMiddleware,
  ],
})
export class HttpModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(CanonicalPathMiddleware, ResponseHeadersMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
