import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

/**
 * Explicit public-route metadata for the API's default-deny guard posture.
 *
 * Authentication and authorization must never infer "public" from a path
 * prefix. Only handlers/classes carrying this metadata bypass the global
 * bearer/audit-read guards and the query throttle.
 */
export const PUBLIC_ROUTE_KEY = 'audit:public-route';

export const Public = (): MethodDecorator =>
  SetMetadata(PUBLIC_ROUTE_KEY, true);

/**
 * Whether the current handler is explicitly public. Class-level metadata is
 * deliberately ignored: a controller-wide public exception would expose every
 * handler and must be a separate, explicit security decision.
 */
export function isPublicRoute(
  reflector: Reflector,
  context: ExecutionContext,
): boolean {
  return reflector.get<boolean>(PUBLIC_ROUTE_KEY, context.getHandler()) === true;
}
