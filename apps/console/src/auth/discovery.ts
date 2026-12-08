import { isLoopbackHostname } from '../lib/config.js';
import { discoveryUrl } from './keycloak-options.js';

/** Development default (T9 final value remains open). */
export const DISCOVERY_TIMEOUT_MS = 10_000;

/**
 * Sanitized discovery/endpoint failure. The message never contains a provider
 * URL, response body or raw network error.
 */
export class LogoutEndpointError extends Error {
  constructor() {
    super('The identity provider logout endpoint could not be validated.');
    this.name = 'LogoutEndpointError';
  }
}

export interface ResolveEndSessionEndpointOptions {
  issuer: string;
  /** Development builds may use loopback HTTP; production requires HTTPS. */
  allowLoopbackHttp: boolean;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

interface DiscoveryDocument {
  issuer?: unknown;
  end_session_endpoint?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Fetch and validate OIDC discovery metadata, returning the trusted
 * `end_session_endpoint`.
 *
 * Validation: exact issuer equality, HTTPS (loopback HTTP only when the caller
 * allows development loopback), endpoint on the exact issuer origin, no
 * credentials and a bounded 10-second development timeout.
 */
export async function resolveEndSessionEndpoint(
  options: ResolveEndSessionEndpointOptions,
): Promise<string> {
  const timeoutMs = options.timeoutMs ?? DISCOVERY_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);

  let expectedIssuer: URL;
  try {
    expectedIssuer = new URL(options.issuer);
  } catch {
    throw new LogoutEndpointError();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetchFn(discoveryUrl(options.issuer), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        signal: controller.signal,
      });
    } catch {
      throw new LogoutEndpointError();
    }

    if (!response.ok) throw new LogoutEndpointError();

    let document: unknown;
    try {
      document = (await response.json()) as unknown;
    } catch {
      throw new LogoutEndpointError();
    }
    if (!isRecord(document)) throw new LogoutEndpointError();
    const discovery = document as DiscoveryDocument;

    if (discovery.issuer !== options.issuer) throw new LogoutEndpointError();
    if (typeof discovery.end_session_endpoint !== 'string') {
      throw new LogoutEndpointError();
    }

    let endpoint: URL;
    try {
      endpoint = new URL(discovery.end_session_endpoint);
    } catch {
      throw new LogoutEndpointError();
    }

    if (endpoint.username !== '' || endpoint.password !== '') {
      throw new LogoutEndpointError();
    }
    if (endpoint.origin !== expectedIssuer.origin) throw new LogoutEndpointError();

    if (endpoint.protocol === 'https:') return endpoint.toString();
    if (
      endpoint.protocol === 'http:' &&
      options.allowLoopbackHttp &&
      isLoopbackHostname(endpoint.hostname)
    ) {
      return endpoint.toString();
    }
    throw new LogoutEndpointError();
  } finally {
    clearTimeout(timer);
  }
}
