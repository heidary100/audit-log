/**
 * AuditReadAccessPolicy seam implementing C-11.
 *
 * M3 permits global `audit.read` access only in development against loopback
 * infrastructure with an explicit synthetic-data attestation. Production
 * startup fails closed (the M3 production guard) until product-level
 * authorization (O1) is approved. A future O1 decision replaces this policy,
 * not the controllers.
 *
 * `source.product` is never an authorization input and `producerId` is never
 * inferred from it.
 */

import type { ApiEnv } from '../config/env.validation.js';
import { assertApprovedDevelopmentEndpoints } from '../config/development-endpoint-allowlist.js';

export const LOOPBACK_HOSTS = ['127.0.0.1', '::1', '[::1]', 'localhost'] as const;

export function isLoopbackHost(hostname: string): boolean {
  return (LOOPBACK_HOSTS as readonly string[]).includes(hostname);
}

function urlHostname(raw: string): string | undefined {
  try {
    return new URL(raw).hostname;
  } catch {
    return undefined;
  }
}

function assertLoopback(raw: string, name: string): void {
  const hostname = urlHostname(raw);
  if (hostname === undefined || !isLoopbackHost(hostname)) {
    throw new Error(
      `Invalid environment: AUDIT_READ_SCOPE=global requires a loopback ${name} host`,
    );
  }
}

/**
 * Validate the development-only global posture. A non-global or unknown
 * scope never reaches here (the environment schema is a closed enum); a
 * configured global scope is refused outside explicit development mode.
 */
export function assertAuditReadAccessPolicy(
  env: Pick<
    ApiEnv,
    | 'AUDIT_READ_SCOPE'
    | 'NODE_ENV'
    | 'AUDIT_SYNTHETIC_DATA_ONLY'
    | 'DATABASE_URL'
    | 'KEYCLOAK_JWKS_URI'
    | 'KEYCLOAK_ISSUER_URL'
  > & { readonly AMQP_CONSUMER_URL?: string | undefined },
): void {
  if (env.AUDIT_READ_SCOPE !== 'global') {
    return;
  }
  if (env.NODE_ENV !== 'development') {
    throw new Error(
      'Invalid environment: AUDIT_READ_SCOPE=global requires NODE_ENV=development',
    );
  }
  if (!env.AUDIT_SYNTHETIC_DATA_ONLY) {
    throw new Error(
      'Invalid environment: AUDIT_READ_SCOPE=global requires AUDIT_SYNTHETIC_DATA_ONLY=true',
    );
  }
  assertApprovedDevelopmentEndpoints({
    DATABASE_URL: env.DATABASE_URL,
    AMQP_CONSUMER_URL: env.AMQP_CONSUMER_URL,
    KEYCLOAK_JWKS_URI: env.KEYCLOAK_JWKS_URI,
  });
  // The browser issuer keeps its existing loopback-only rule; the allowlist
  // never applies to it.
  assertLoopback(env.KEYCLOAK_ISSUER_URL, 'issuer');
}
