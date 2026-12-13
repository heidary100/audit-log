/**
 * Development-only host canonicalization for the console.
 *
 * Vite prints the dev URL as `http://localhost:5174`, but the development
 * Keycloak `audit-console` client deliberately registers only the exact
 * `http://127.0.0.1:5174` redirect/web-origin values (D-M4-07). Opening the
 * printed `localhost` URL therefore makes every OIDC redirect fail with
 * `invalid_redirect_uri` before the login form can render.
 *
 * This helper redirects only in development and only for the `localhost`
 * alias. Production builds never redirect, and the Keycloak allow-list is not
 * widened. The path, query and fragment are preserved.
 */

export const DEVELOPMENT_LOOPBACK_ALIAS = 'localhost';
export const DEVELOPMENT_CANONICAL_HOST = '127.0.0.1';

export function canonicalDevelopmentOrigin(
  href: string,
  development: boolean,
): string | null {
  if (!development) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.hostname !== DEVELOPMENT_LOOPBACK_ALIAS) {
    return null;
  }
  url.hostname = DEVELOPMENT_CANONICAL_HOST;
  return url.toString();
}

export interface DevelopmentLocation {
  readonly href: string;
  replace(url: string): void;
}

/**
 * Redirect to the canonical loopback host when needed. Returns whether a
 * redirect was started so the caller can avoid initializing auth on the
 * disallowed origin.
 */
export function redirectToCanonicalDevelopmentOrigin(
  location: DevelopmentLocation,
  development: boolean,
): boolean {
  const canonical = canonicalDevelopmentOrigin(location.href, development);
  if (canonical === null) {
    return false;
  }
  location.replace(canonical);
  return true;
}
