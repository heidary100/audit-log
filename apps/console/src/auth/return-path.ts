/**
 * Root-relative, path-only login return handling.
 *
 * Only the pre-login pathname is retained; filter, ordering, page-size and
 * cursor query state is never stored or restored (D-M4-20). Absolute
 * same-origin URLs, protocol-relative forms, schemes, encoded separators and
 * values that normalize to an external origin fall back to `/events`.
 */

import {
  AUTH_CALLBACK_PATH,
  SILENT_CHECK_PATH,
} from './keycloak-options.js';

export const DEFAULT_RETURN_PATH = '/events';

/** Maximum accepted return-path length before failing closed. */
const MAX_RETURN_PATH_LENGTH = 2048;

const ENCODED_SEPARATOR = /%(?:2f|5c)/i;
const CONTROL_OR_WHITESPACE = /[\u0000-\u001f\u007f\s]/;

/**
 * Return a safe root-relative pathname, or `/events` when the input is absent,
 * ambiguous or unsafe. Query strings and fragments are dropped.
 */
export function sanitizeReturnPath(
  raw: string | null | undefined,
  consoleOrigin: string,
): string {
  if (raw === null || raw === undefined) return DEFAULT_RETURN_PATH;
  if (raw.length === 0 || raw.length > MAX_RETURN_PATH_LENGTH) {
    return DEFAULT_RETURN_PATH;
  }
  if (ENCODED_SEPARATOR.test(raw)) return DEFAULT_RETURN_PATH;
  if (raw.includes('\\')) return DEFAULT_RETURN_PATH;
  if (!raw.startsWith('/') || raw.startsWith('//')) return DEFAULT_RETURN_PATH;
  if (CONTROL_OR_WHITESPACE.test(raw)) return DEFAULT_RETURN_PATH;

  let origin: string;
  let resolved: URL;
  try {
    origin = new URL(consoleOrigin).origin;
    resolved = new URL(raw, origin);
  } catch {
    return DEFAULT_RETURN_PATH;
  }

  // A path that normalizes to `//host` would be interpreted as an external
  // origin by a later navigation.
  if (resolved.pathname.startsWith('//')) return DEFAULT_RETURN_PATH;

  // The callback and silent-check endpoints must never be a post-login
  // destination: they would re-enter callback handling without a transaction
  // or frame the silent-check page, instead of showing the console.
  if (
    isReservedAuthPath(resolved.pathname) ||
    isReservedAuthPath(decodePathname(resolved.pathname))
  ) {
    return DEFAULT_RETURN_PATH;
  }

  return resolved.pathname;
}

function isReservedAuthPath(pathname: string | null): boolean {
  return pathname === AUTH_CALLBACK_PATH || pathname === SILENT_CHECK_PATH;
}

/** Decode percent-encoded unreserved characters, or null when malformed. */
function decodePathname(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/** True when `raw` already is a plain root path (`/`). */
export function isRootPath(pathname: string): boolean {
  return pathname === '/';
}
