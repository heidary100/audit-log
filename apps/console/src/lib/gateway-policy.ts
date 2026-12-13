/**
 * Production-gateway policy reference for the read-only console.
 *
 * The development Vite server deliberately keeps its CSP minimal so HMR works
 * (task 8.5). These values document the production gateway's required
 * headers and the access-log query redaction rules. They are shared,
 * unit-tested policy data; the gateway itself is operations-owned and is not
 * deployed from this repository.
 */

export interface GatewayHeaders {
  readonly 'Content-Security-Policy': string;
  readonly 'X-Frame-Options': 'DENY' | 'SAMEORIGIN';
  readonly 'Referrer-Policy': 'no-referrer';
  readonly 'X-Content-Type-Options': 'nosniff';
  readonly 'Cache-Control': 'no-store';
  readonly 'Strict-Transport-Security': string;
}

const HSTS = 'max-age=31536000; includeSubDomains';

/** Full production CSP for the console document. */
export function productionDocumentCsp(keycloakOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${keycloakOrigin}`,
    `frame-src 'self' ${keycloakOrigin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    `form-action 'self' ${keycloakOrigin}`,
    "object-src 'none'",
  ].join('; ');
}

/** Full production CSP for the same-origin silent-check page only. */
export const PRODUCTION_SILENT_CHECK_CSP =
  "default-src 'none'; script-src 'self'; frame-ancestors 'self'; base-uri 'none'";

export function productionDocumentHeaders(
  keycloakOrigin: string,
): GatewayHeaders {
  return {
    'Content-Security-Policy': productionDocumentCsp(keycloakOrigin),
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Strict-Transport-Security': HSTS,
  };
}

export function productionSilentCheckHeaders(): GatewayHeaders {
  return {
    'Content-Security-Policy': PRODUCTION_SILENT_CHECK_CSP,
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Strict-Transport-Security': HSTS,
  };
}

/**
 * Query-string redaction for gateway access logs. Console documents (events,
 * batches, callback, post-logout `/`, silent-check assets) and `/v1/events`
 * requests may carry filters, authorization codes, OIDC state or cursors.
 * Static asset version queries remain untouched.
 */
export function redactAccessLogTarget(target: string): string {
  const hashIndex = target.indexOf('#');
  const withoutFragment =
    hashIndex === -1 ? target : target.slice(0, hashIndex);
  const queryIndex = withoutFragment.indexOf('?');
  const pathname =
    queryIndex === -1 ? withoutFragment : withoutFragment.slice(0, queryIndex);

  const sensitive =
    pathname === '/' ||
    pathname === '/auth/callback' ||
    pathname === '/silent-check-sso.html' ||
    pathname === '/silent-check-sso.js' ||
    pathname === '/events' ||
    pathname.startsWith('/events/') ||
    pathname === '/batches' ||
    pathname.startsWith('/batches/') ||
    pathname === '/v1/events' ||
    pathname.startsWith('/v1/events/');

  return sensitive ? pathname : withoutFragment;
}
