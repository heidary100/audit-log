/**
 * M3 production fail-closed guards (O1/O7 remain open).
 *
 * While O1 is open, production startup always refuses M3 read access.
 * Independently, production refuses development/placeholder OIDC and
 * infrastructure values and requires explicit security-relevant numeric
 * settings. The M2 T1 guard still blocks production startup afterwards, so
 * this guard is exported as a pure function and tested in isolation with
 * exact reasons.
 */

import { isLoopbackHost } from './audit-read-access-policy.js';
import type { ApiEnv, AppEnv, ConsumerEnv } from '../config/env.validation.js';

export const PRODUCTION_SECURITY_NUMERIC_KEYS = [
  'KEYCLOAK_HTTP_TIMEOUT_MS',
  'KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS',
  'KEYCLOAK_CLOCK_TOLERANCE_SECONDS',
  'AUDIT_CURSOR_TTL_SECONDS',
  'QUERY_RATE_LIMIT_WINDOW_SECONDS',
  'QUERY_RATE_LIMIT_MAX_REQUESTS',
  'QUERY_RATE_LIMIT_MAX_KEYS',
  'BATCH_STALE_AFTER_SECONDS',
  'INGEST_VISIBILITY_LAG_SECONDS',
  'INGEST_TRANSACTION_TIMEOUT_MS',
] as const;

export const CONSUMER_PRODUCTION_SECURITY_NUMERIC_KEYS = [
  'INGEST_VISIBILITY_LAG_SECONDS',
  'INGEST_TRANSACTION_TIMEOUT_MS',
] as const;

function hostnameOf(raw: string): string | undefined {
  try {
    return new URL(raw).hostname;
  } catch {
    return undefined;
  }
}

function isDevelopmentPlaceholder(raw: string): boolean {
  const lower = raw.toLowerCase();
  if (lower.includes('change_me') || lower.includes('local-dev')) {
    return true;
  }
  const hostname = hostnameOf(raw);
  if (hostname !== undefined) {
    return isLoopbackHost(hostname) || hostname === 'example.invalid' || hostname.endsWith('.invalid');
  }
  return lower.includes('example.invalid');
}

function assertNoDevelopmentValues(pairs: ReadonlyArray<readonly [string, string]>): void {
  for (const [key, value] of pairs) {
    if (isDevelopmentPlaceholder(value)) {
      throw new Error(
        `Invalid environment: ${key} must not use a development or placeholder value when NODE_ENV=production (O7 is open)`,
      );
    }
  }
}

function assertNonExampleProductionFile(key: string, value: string | undefined): void {
  if (
    value === undefined ||
    isDevelopmentPlaceholder(value) ||
    value.toLowerCase().includes('.example.')
  ) {
    throw new Error(
      `Invalid environment: ${key} must be a non-placeholder path when NODE_ENV=production`,
    );
  }
}

/**
 * Fail closed before parsing when a security-relevant numeric setting is
 * omitted in production; development defaults are never inherited.
 */
export function assertExplicitProductionSettings(
  rawConfig: Record<string, unknown>,
  nodeEnv: AppEnv['NODE_ENV'],
  keys: readonly string[] = PRODUCTION_SECURITY_NUMERIC_KEYS,
): void {
  if (nodeEnv !== 'production') {
    return;
  }
  for (const key of keys) {
    const value = rawConfig[key];
    if (value === undefined || value === '') {
      throw new Error(
        `Invalid environment: ${key} is required in production; development defaults are not inherited`,
      );
    }
  }
}

/** Deny development/placeholder OIDC, database, and read-scope values for API startup. */
export function assertApiProductionGuards(env: ApiEnv): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  const developmentValues: Array<[string, string]> = [
    ['KEYCLOAK_ISSUER_URL', env.KEYCLOAK_ISSUER_URL],
    ['KEYCLOAK_CLIENT_ID', env.KEYCLOAK_CLIENT_ID],
    ['KEYCLOAK_AUDIENCE', env.KEYCLOAK_AUDIENCE],
    ['KEYCLOAK_AUDIT_READ_ROLE', env.KEYCLOAK_AUDIT_READ_ROLE],
    ['DATABASE_URL', env.DATABASE_URL],
  ];
  if (env.KEYCLOAK_JWKS_URI !== undefined) {
    developmentValues.push(['KEYCLOAK_JWKS_URI', env.KEYCLOAK_JWKS_URI]);
  }
  assertNoDevelopmentValues(developmentValues);

  if (env.KEYCLOAK_ISSUER_URL.includes('/realms/audit-dev')) {
    throw new Error(
      'Invalid environment: the development realm audit-dev is refused when NODE_ENV=production (O7 is open)',
    );
  }
  if (
    env.KEYCLOAK_CLIENT_ID === 'audit-service' ||
    env.KEYCLOAK_AUDIENCE === 'audit-service' ||
    env.KEYCLOAK_AUDIT_READ_ROLE === 'audit.read'
  ) {
    throw new Error(
      'Invalid environment: development OIDC client/role values are refused when NODE_ENV=production (O7 is open)',
    );
  }

  if (env.AUDIT_READ_SCOPE !== 'scoped') {
    throw new Error(
      'Invalid environment: NODE_ENV=production requires AUDIT_READ_SCOPE=scoped (global or unset scope is refused)',
    );
  }
  assertNonExampleProductionFile('AUDIT_READ_POLICY_FILE', env.AUDIT_READ_POLICY_FILE);
}

/** Deny development/placeholder database, broker URL, and registry path for consumer startup. */
export function assertConsumerProductionGuards(
  env: Pick<ConsumerEnv, 'NODE_ENV' | 'DATABASE_URL' | 'AMQP_CONSUMER_URL' | 'PRODUCER_REGISTRY_FILE'>,
): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }
  assertNoDevelopmentValues([
    ['DATABASE_URL', env.DATABASE_URL],
    ['AMQP_CONSUMER_URL', env.AMQP_CONSUMER_URL],
  ]);
  assertNonExampleProductionFile('PRODUCER_REGISTRY_FILE', env.PRODUCER_REGISTRY_FILE);
}

/**
 * Deny development/placeholder OIDC and infrastructure values in production,
 * enforcing both API and Consumer guards for combined AppEnv callers.
 */
export function assertM3ProductionGuards(env: AppEnv): void {
  assertApiProductionGuards(env);
  assertConsumerProductionGuards(env);
}
