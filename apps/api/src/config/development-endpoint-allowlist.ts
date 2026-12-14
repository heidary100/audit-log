/**
 * Code-defined development endpoint allowlist (M5.0 design §4).
 *
 * This is not configurable: there is no environment variable that adds a
 * host, wildcard or alternate profile. It is consulted only after the caller
 * has proven all three development gates (NODE_ENV=development,
 * AUDIT_READ_SCOPE=global, AUDIT_SYNTHETIC_DATA_ONLY=true).
 *
 * Every endpoint is checked twice: the raw string must be canonical, and the
 * parsed URL must agree with it component-for-component. Ambiguous or
 * non-canonical input is rejected rather than normalized into an approved
 * endpoint.
 */

export const DEVELOPMENT_ENDPOINT_PROFILES = ['compose', 'host'] as const;

export type DevelopmentEndpointProfile = (typeof DEVELOPMENT_ENDPOINT_PROFILES)[number];

export const INTERNAL_COMPOSE_JWKS_URI =
  'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs';

const COMPOSE_DATABASE_HOST = 'postgres';
const COMPOSE_DATABASE_PORT = '5432';
const COMPOSE_BROKER_HOST = 'rabbitmq';
const COMPOSE_BROKER_PORT = '5672';
const COMPOSE_JWKS_HOST = 'keycloak';
const COMPOSE_JWKS_PORT = '8080';

const HOST_DATABASE_PORT = '5433';
const HOST_BROKER_PORT = '5672';
const HOST_JWKS_PORT = '8180';

const DATABASE_PATH = '/audit_logs';
const DATABASE_QUERY = 'schema=public';
const DATABASE_SCHEMES = ['postgresql', 'postgres'] as const;
const ENDPOINT_LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'] as const;
const COMPOSE_JWKS_PATH = '/realms/audit-dev/protocol/openid-connect/certs';

export interface DevelopmentEndpointInput {
  readonly DATABASE_URL: string;
  readonly AMQP_CONSUMER_URL?: string | undefined;
  readonly KEYCLOAK_JWKS_URI: string | undefined;
}

interface AnalyzedEndpointUrl {
  readonly scheme: string;
  readonly username: string | undefined;
  readonly host: string;
  readonly port: string | undefined;
  readonly path: string;
  readonly query: string | undefined;
  readonly parsed: URL;
}

function findAuthorityEnd(value: string): number {
  const delimiters = [value.indexOf('/'), value.indexOf('?')].filter(
    (index) => index !== -1,
  );
  if (delimiters.length === 0) {
    return value.length;
  }
  return Math.min(...delimiters);
}

function analyzeEndpointUrl(raw: string): AnalyzedEndpointUrl | undefined {
  // Fragments and backslashes are always non-canonical/ambiguous here.
  if (raw.includes('#') || raw.includes('\\')) {
    return undefined;
  }

  const schemeSeparator = raw.indexOf('://');
  if (schemeSeparator <= 0) {
    return undefined;
  }
  const scheme = raw.slice(0, schemeSeparator);
  const remainder = raw.slice(schemeSeparator + 3);
  if (remainder === '') {
    return undefined;
  }

  const authorityEnd = findAuthorityEnd(remainder);
  const authority = remainder.slice(0, authorityEnd);
  const rest = remainder.slice(authorityEnd);
  if (authority === '') {
    return undefined;
  }

  const firstAt = authority.indexOf('@');
  const lastAt = authority.lastIndexOf('@');
  if (firstAt !== lastAt) {
    return undefined;
  }

  let username: string | undefined;
  let hostPort = authority;
  if (firstAt !== -1) {
    const userinfo = authority.slice(0, firstAt);
    hostPort = authority.slice(firstAt + 1);
    const colon = userinfo.indexOf(':');
    if (colon <= 0) {
      return undefined;
    }
    username = userinfo.slice(0, colon);
  }
  if (hostPort === '') {
    return undefined;
  }

  let host: string;
  let port: string | undefined;
  if (hostPort.startsWith('[')) {
    const close = hostPort.indexOf(']');
    if (close === -1) {
      return undefined;
    }
    host = hostPort.slice(0, close + 1);
    const remainderHost = hostPort.slice(close + 1);
    if (remainderHost === '') {
      port = undefined;
    } else if (remainderHost.startsWith(':') && /^\d+$/.test(remainderHost.slice(1))) {
      port = remainderHost.slice(1);
    } else {
      return undefined;
    }
  } else {
    const colon = hostPort.indexOf(':');
    if (colon === -1) {
      host = hostPort;
      port = undefined;
    } else {
      host = hostPort.slice(0, colon);
      const portPart = hostPort.slice(colon + 1);
      if (!/^\d+$/.test(portPart)) {
        return undefined;
      }
      port = portPart;
    }
  }
  if (host === '') {
    return undefined;
  }

  const queryIndex = rest.indexOf('?');
  const path = queryIndex === -1 ? rest : rest.slice(0, queryIndex);
  const query = queryIndex === -1 ? undefined : rest.slice(queryIndex + 1);

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== `${scheme}:`) {
    return undefined;
  }
  const rawHost = port === undefined ? host : `${host}:${port}`;
  if (parsed.host !== rawHost) {
    return undefined;
  }
  if (parsed.pathname !== path) {
    return undefined;
  }
  const rawSearch = query === undefined ? '' : `?${query}`;
  if (parsed.search !== rawSearch) {
    return undefined;
  }
  if (parsed.username !== (username ?? '')) {
    return undefined;
  }

  return { scheme, username, host, port, path, query, parsed };
}

function hasDatabaseQuery(url: AnalyzedEndpointUrl, required: boolean): boolean {
  if (url.query === undefined) {
    return !required;
  }
  return url.query === DATABASE_QUERY;
}

function isComposeDatabase(raw: string): boolean {
  const url = analyzeEndpointUrl(raw);
  return (
    url !== undefined &&
    (DATABASE_SCHEMES as readonly string[]).includes(url.scheme) &&
    url.username === 'audit_app' &&
    url.host === COMPOSE_DATABASE_HOST &&
    (url.port === undefined || url.port === COMPOSE_DATABASE_PORT) &&
    url.path === DATABASE_PATH &&
    hasDatabaseQuery(url, true)
  );
}

function isHostDatabase(raw: string): boolean {
  const url = analyzeEndpointUrl(raw);
  return (
    url !== undefined &&
    (DATABASE_SCHEMES as readonly string[]).includes(url.scheme) &&
    url.username === 'audit_app' &&
    isEndpointLoopbackHost(url.host) &&
    url.port === HOST_DATABASE_PORT &&
    url.path === DATABASE_PATH &&
    hasDatabaseQuery(url, false)
  );
}

function isComposeBroker(raw: string): boolean {
  const url = analyzeEndpointUrl(raw);
  return (
    url !== undefined &&
    url.scheme === 'amqp' &&
    url.username === 'audit-consumer-dev' &&
    url.host === COMPOSE_BROKER_HOST &&
    (url.port === undefined || url.port === COMPOSE_BROKER_PORT) &&
    (url.path === '' || url.path === '/') &&
    url.query === undefined
  );
}

function isHostBroker(raw: string): boolean {
  const url = analyzeEndpointUrl(raw);
  return (
    url !== undefined &&
    url.scheme === 'amqp' &&
    url.username === 'audit-consumer-dev' &&
    isEndpointLoopbackHost(url.host) &&
    url.port === HOST_BROKER_PORT &&
    (url.path === '' || url.path === '/') &&
    url.query === undefined
  );
}

function isComposeJwks(raw: string): boolean {
  const url = analyzeEndpointUrl(raw);
  return (
    url !== undefined &&
    url.scheme === 'http' &&
    url.username === undefined &&
    url.host === COMPOSE_JWKS_HOST &&
    url.port === COMPOSE_JWKS_PORT &&
    url.path === COMPOSE_JWKS_PATH &&
    url.query === undefined
  );
}

function isCanonicalJwksPath(path: string): boolean {
  if (!path.startsWith('/') || path === '/' || path.endsWith('/')) {
    return false;
  }
  // Percent-encoded, doubled and dot/traversal-like segments are either
  // rejected here or already mismatched by the raw-vs-parsed path check.
  return !path.includes('%') && !path.includes('//');
}

function isHostJwks(raw: string): boolean {
  const url = analyzeEndpointUrl(raw);
  return (
    url !== undefined &&
    url.scheme === 'http' &&
    url.username === undefined &&
    isEndpointLoopbackHost(url.host) &&
    url.port === HOST_JWKS_PORT &&
    isCanonicalJwksPath(url.path) &&
    url.query === undefined
  );
}

function isEndpointLoopbackHost(host: string): boolean {
  return (ENDPOINT_LOOPBACK_HOSTS as readonly string[]).includes(host);
}

/**
 * Validate that the runtime endpoints match exactly one approved development
 * profile. Returns the matched profile for tests/diagnostics.
 */
export function assertApprovedDevelopmentEndpoints(
  input: DevelopmentEndpointInput,
): DevelopmentEndpointProfile {
  const database = isComposeDatabase(input.DATABASE_URL)
    ? 'compose'
    : isHostDatabase(input.DATABASE_URL)
      ? 'host'
      : undefined;
  if (database === undefined) {
    throw new Error(
      'Invalid environment: AUDIT_READ_SCOPE=global requires a loopback database host or the approved Compose endpoint',
    );
  }

  if (input.AMQP_CONSUMER_URL !== undefined) {
    const broker = isComposeBroker(input.AMQP_CONSUMER_URL)
      ? 'compose'
      : isHostBroker(input.AMQP_CONSUMER_URL)
        ? 'host'
        : undefined;
    if (broker === undefined) {
      throw new Error(
        'Invalid environment: AUDIT_READ_SCOPE=global requires a loopback broker host or the approved Compose endpoint',
      );
    }

    if (database !== broker) {
      throw new Error(
        'Invalid environment: AUDIT_READ_SCOPE=global requires one consistent development endpoint profile',
      );
    }
  }

  const jwksUri = input.KEYCLOAK_JWKS_URI;
  if (database === 'compose') {
    if (jwksUri === undefined || !isComposeJwks(jwksUri)) {
      throw new Error(
        'Invalid environment: AUDIT_READ_SCOPE=global requires the approved internal JWKS endpoint in the Compose profile',
      );
    }
    return 'compose';
  }

  if (jwksUri !== undefined && !isHostJwks(jwksUri)) {
    throw new Error(
      'Invalid environment: AUDIT_READ_SCOPE=global requires a loopback explicit JWKS host',
    );
  }
  return 'host';
}

/** Exact raw-plus-parsed check shared by the policy and JWKS secure-URL gate. */
export function isExactInternalComposeJwksUri(raw: string): boolean {
  return isComposeJwks(raw);
}

export interface ComposeJwksAssertionInput {
  readonly NODE_ENV: string;
  readonly DATABASE_URL: string;
  readonly AMQP_CONSUMER_URL?: string | undefined;
  readonly KEYCLOAK_JWKS_URI: string | undefined;
}

/**
 * Compose-runtime startup assertion (M5.0 design §7).
 *
 * The API and consumer run with the Compose database/broker endpoints and
 * cannot reach the host loopback Keycloak. When either endpoint is the Compose
 * one, an explicit `KEYCLOAK_JWKS_URI` is mandatory and must be exactly the
 * internal Compose JWKS endpoint, so startup never falls back to discovery
 * against the container's own loopback. Host development keeps its existing
 * optional JWKS/discovery behavior. Errors are deliberately value-free.
 */
export function assertComposeJwksConfigured(input: ComposeJwksAssertionInput): void {
  if (input.NODE_ENV !== 'development') {
    return;
  }
  const composeBroker =
    input.AMQP_CONSUMER_URL !== undefined && isComposeBroker(input.AMQP_CONSUMER_URL);
  if (!isComposeDatabase(input.DATABASE_URL) && !composeBroker) {
    return;
  }

  const jwksUri = input.KEYCLOAK_JWKS_URI;
  if (jwksUri === undefined || jwksUri === '') {
    throw new Error(
      'Invalid environment: KEYCLOAK_JWKS_URI is required for the Compose development profile; discovery inside the API container is prohibited',
    );
  }
  if (!isComposeJwks(jwksUri)) {
    throw new Error(
      'Invalid environment: KEYCLOAK_JWKS_URI must be the exact internal Compose JWKS endpoint in the Compose development profile',
    );
  }
}
