import { Inject, Injectable, Optional } from '@nestjs/common';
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
import type { AuditReadPolicy } from './audit-read-policy.js';
import type { AuthenticatedRequest } from './principal-request.js';
import { AUDIT_READ_POLICY } from './tokens.js';

/**
 * Audit-read authorization guard. Runs after bearer authentication and before
 * pipes/controllers. Enforces either development-only `global` role access or
 * `scoped` role-to-producer access, attaching the resolved scope grant onto the
 * request for downstream query/batch enforcement.
 */
@Injectable()
export class AuditReadRoleGuard implements CanActivate {
  private readonly roleName: string;

  private readonly readScope: AppEnv['AUDIT_READ_SCOPE'];

  constructor(
    config: ConfigService<AppEnv, true>,
    @Inject(QUERY_METRICS) private readonly metrics: QueryMetrics,
    private readonly reflector: Reflector,
    @Optional() @Inject(AUDIT_READ_POLICY) private readonly policy?: AuditReadPolicy,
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
    const principal = request.principal;

    if (this.readScope === 'global') {
      if (principal === undefined || !principal.roles.includes(this.roleName)) {
        this.metrics.recordGuardRejection(queryResourceForPath(path), 403);
        throw forbidden();
      }
      request.auditReadScope = { mode: 'global' };
      return true;
    }

    if (this.readScope === 'scoped') {
      if (principal === undefined || this.policy === undefined) {
        this.metrics.recordGuardRejection(queryResourceForPath(path), 403);
        throw forbidden();
      }
      const allowedProducerIds = this.policy.resolveAllowedProducers(principal.roles);
      if (allowedProducerIds.length === 0) {
        this.metrics.recordGuardRejection(queryResourceForPath(path), 403);
        throw forbidden();
      }
      request.auditReadScope = { mode: 'scoped', allowedProducerIds };
      return true;
    }

    this.metrics.recordGuardRejection(queryResourceForPath(path), 403);
    throw forbidden();
  }
}
