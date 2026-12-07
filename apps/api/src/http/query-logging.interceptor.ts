import {
  HttpException,
  Inject,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { catchError, tap, throwError } from 'rxjs';
import { NestSafeLogger } from '../observability/safe-logger.js';
import { ProblemDetailsException, isV1Path } from './problem-details.js';
import {
  QUERY_METRICS,
  queryResourceForPath,
  type QueryMetrics,
} from './query-metrics.js';

interface LoggedRequest {
  readonly method?: string;
  readonly path?: string;
  readonly originalUrl?: string;
  readonly route?: { readonly path?: string };
}

interface LoggedResponse {
  statusCode?: number;
}

function errorStatus(error: unknown): number {
  if (error instanceof ProblemDetailsException) {
    return error.status;
  }
  if (error instanceof HttpException) {
    return error.getStatus();
  }
  return 500;
}

/**
 * `/v1` observability: records bounded query metrics and a safe operational
 * log (method, route template, status, duration only — C-12/O2). No token,
 * subject, query value, body or result count is observed.
 */
@Injectable()
export class QueryLoggingInterceptor implements NestInterceptor {
  constructor(
    @Inject(QUERY_METRICS)
    private readonly metrics: QueryMetrics,
    private readonly logger: NestSafeLogger,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<LoggedRequest>();
    const path = request.path ?? request.originalUrl;
    if (!isV1Path(path)) {
      return next.handle();
    }

    const response = context.switchToHttp().getResponse<LoggedResponse>();
    const started = performance.now();
    const method = request.method ?? 'UNKNOWN';
    const route = request.route?.path ?? 'unknown';
    const resource = queryResourceForPath(path);

    const record = (status: number): void => {
      const durationSeconds = (performance.now() - started) / 1_000;
      this.metrics.recordRequest(resource, status, durationSeconds);
      this.logger.query({
        method,
        route,
        status,
        durationMs: Math.max(0, Math.round(durationSeconds * 1_000)),
      });
    };

    return next.handle().pipe(
      tap(() => {
        record(response.statusCode ?? 200);
      }),
      catchError((error: unknown) => {
        record(errorStatus(error));
        return throwError(() => error);
      }),
    );
  }
}
