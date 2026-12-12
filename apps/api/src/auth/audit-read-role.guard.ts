import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { AppEnv } from '../config/env.validation.js';
import { forbidden } from '../http/problem-details.js';
import { isPublicRoute } from '../http/public-route.js';
import {
  QUERY_METRICS,
  queryResourceForPath,
  type QueryMetrics,
} from '../http/query-metrics.js';
import type { AuthenticatedRequest } from './principal-request.js';

/**
 * Audit-read role guard. It runs after bearer authentication and before
 * pipes/controllers, so an authorized caller cannot probe resource existence.
 */
@Injectable()
export class AuditReadRoleGuard implements CanActivate {
  private readonly roleName: string;

  private readonly readScope: AppEnv['AUDIT_READ_SCOPE'];

  constructor(
    config: ConfigService<AppEnv, true>,
    @Inject(QUERY_METRICS) private readonly metrics: QueryMetrics,
    private readonly reflector: Reflector,
  ) {
    this.roleName = config.get('KEYCLOAK_AUDIT_READ_ROLE', { infer: true });
    this.readScope = config.get('AUDIT_READ_SCOPE', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    // Default-deny: only explicitly marked public handlers bypass the guard.
    if (isPublicRoute(this.reflector, context)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const path = request.path ?? request.originalUrl;
    // M3 has exactly one approved scope (`global`, development-only). A
    // missing/unknown scope means no authorized read path; startup already
    // fails closed for an unsupported value.
    if (this.readScope !== 'global') {
      this.metrics.recordGuardRejection(queryResourceForPath(path), 403);
      throw forbidden();
    }
    const principal = request.principal;
    if (principal === undefined || !principal.roles.includes(this.roleName)) {
      this.metrics.recordGuardRejection(queryResourceForPath(path), 403);
      throw forbidden();
    }
    return true;
  }
}
