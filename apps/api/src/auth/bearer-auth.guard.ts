import {
  Inject,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  serviceUnavailable,
  unauthorized,
} from '../http/problem-details.js';
import { isPublicRoute } from '../http/public-route.js';
import { extractBearerToken } from './bearer.js';
import { AuthenticationError, AuthenticationUnavailableError } from './errors.js';
import type { AuthenticatedRequest } from './principal-request.js';
import type { Principal } from './token-verifier.js';
import { OIDC_TOKEN_VERIFIER } from './tokens.js';
import {
  QUERY_METRICS,
  queryResourceForPath,
  type QueryMetrics,
} from '../http/query-metrics.js';

/**
 * Bearer authentication guard. A missing/malformed/invalid token is 401 with
 * `WWW-Authenticate`; an unavailable JWKS/discovery dependency is 503. Only
 * `{ subject, roles }` is attached to the request; the token and full claim
 * set are never echoed or logged.
 */
@Injectable()
export class BearerAuthGuard implements CanActivate {
  constructor(
    @Inject(OIDC_TOKEN_VERIFIER)
    private readonly verifier: {
      verify(token: string): Promise<Principal>;
    },
    @Inject(QUERY_METRICS)
    private readonly metrics: QueryMetrics,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Default-deny: only explicitly marked public handlers bypass the guard.
    // A path that merely fails a `/v1` prefix test is not public.
    if (isPublicRoute(this.reflector, context)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const path = request.path ?? request.originalUrl;

    try {
      const token = extractBearerToken(request.headers as Record<string, unknown>);
      request.principal = await this.verifier.verify(token);
      return true;
    } catch (error) {
      if (error instanceof AuthenticationUnavailableError) {
        this.metrics.recordAuthFailure('jwks_unavailable');
        this.metrics.recordGuardRejection(queryResourceForPath(path), 503);
        throw serviceUnavailable('The authentication key set is unavailable.');
      }
      if (error instanceof AuthenticationError) {
        this.metrics.recordAuthFailure(error.reason);
        this.metrics.recordGuardRejection(queryResourceForPath(path), 401);
        throw unauthorized();
      }
      throw error;
    }
  }
}
