import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../config/env.validation.js';
import { forbidden, isV1Path } from '../http/problem-details.js';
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
  ) {
    this.roleName = config.get('KEYCLOAK_AUDIT_READ_ROLE', { infer: true });
    this.readScope = config.get('AUDIT_READ_SCOPE', { infer: true });
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const path = request.path ?? request.originalUrl;
    if (!isV1Path(path)) {
      return true;
    }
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
