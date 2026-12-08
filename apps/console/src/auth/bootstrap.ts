import { AUTH_CALLBACK_PATH } from './keycloak-options.js';
import {
  consumeLogoutState,
  setSilentSsoSuppression,
  type AuthStorage,
} from './storage.js';

/**
 * Minimal login-page location contract. `window.location` satisfies it and
 * tests can inject a deterministic fake.
 */
export interface AuthLocation {
  readonly origin: string;
  readonly pathname: string;
  readonly search: string;
  readonly href: string;
  /** Raw fragment including `#`, when the runtime provides one. */
  readonly hash?: string;
  assign(url: string): void;
}

/** Minimal history contract so callback cleanup preserves router state. */
export interface AuthHistory {
  readonly state: unknown;
  replaceState(data: unknown, unused: string, url?: string | null): void;
}

export type AuthBootstrap =
  | { kind: 'callback' }
  | {
      kind: 'post-logout';
      outcome: 'validated' | 'rejected' | 'storage-error';
    }
  | { kind: 'standard' };

export interface AuthBootstrapOptions {
  location: Pick<AuthLocation, 'origin' | 'pathname' | 'search'> & {
    hash?: string | undefined;
  };
  history: AuthHistory;
  storage: AuthStorage;
  now: number;
}

const AUTHORIZATION_PARAMETERS = ['code', 'state', 'error'] as const;

/**
 * Normalize the route for auth classification only: strip trailing slashes
 * (except the root) so `/auth/callback/` is still the callback route. The
 * address bar is not rewritten for ordinary routes.
 */
function normalizePathname(pathname: string): string {
  if (pathname === '/') return '/';
  const normalized = pathname.replace(/\/+$/, '');
  return normalized.length === 0 ? '/' : normalized;
}

function stripAuthorizationParameters(
  options: AuthBootstrapOptions,
  hash: string | undefined,
): boolean {
  const params = new URLSearchParams(options.location.search);
  let changed = false;
  for (const key of AUTHORIZATION_PARAMETERS) {
    if (params.has(key)) {
      params.delete(key);
      changed = true;
    }
  }

  const rawHash = (hash ?? '').replace(/^#/, '');
  const hashParams = new URLSearchParams(rawHash);
  let hashChanged = false;
  for (const key of AUTHORIZATION_PARAMETERS) {
    if (hashParams.has(key)) {
      hashParams.delete(key);
      hashChanged = true;
    }
  }

  if (!changed && !hashChanged) return false;

  const search = params.toString();
  const nextHash = hashChanged ? hashParams.toString() : rawHash;
  const target =
    `${options.location.pathname}${search.length > 0 ? `?${search}` : ''}` +
    `${nextHash.length > 0 ? `#${nextHash}` : ''}`;
  try {
    // Preserve router state and never push a new history entry.
    options.history.replaceState(options.history.state, '', target);
  } catch {
    // The parameters are never read by the console; a rejected replace is
    // not worth a provider-facing error.
  }
  return true;
}

/**
 * Pre-init location guard.
 *
 * Runs before any Keycloak initialization so the post-logout `?state=` return
 * is validated and removed with a replace navigation before the adapter or the
 * router can observe it. It is never an explorer filter and is never forwarded
 * to the API. The callback path is only detected here; its replay marker is
 * consumed by the controller before init.
 */
export function bootstrapAuthTransaction(
  options: AuthBootstrapOptions,
): AuthBootstrap {
  const pathname = normalizePathname(options.location.pathname);

  // Normalize trailing slashes before classification so `/auth/callback/`
  // (and a query-bearing variant) still take the callback path.
  if (pathname === AUTH_CALLBACK_PATH) {
    return { kind: 'callback' };
  }

  if (pathname !== '/') {
    // An authorization response that lands on an ordinary route is never
    // treated as sign-in. Remove its code/state/error parameters before any
    // non-callback initialization so they cannot leak into the explorer URL.
    stripAuthorizationParameters(options, options.location.hash);
    return { kind: 'standard' };
  }

  const params = new URLSearchParams(options.location.search);
  if (!params.has('state')) {
    // A stray authorization response at the root is not a logout return; strip
    // it before any non-callback init.
    stripAuthorizationParameters(options, options.location.hash);
    return { kind: 'standard' };
  }

  const state = params.get('state') as string;
  let outcome: 'validated' | 'rejected' | 'storage-error';
  try {
    outcome = consumeLogoutState(options.storage, state, options.now)
      ? 'validated'
      : 'rejected';
  } catch {
    outcome = 'storage-error';
  }

  // Suppression is forced for any root `?state=` return, regardless of
  // whether the one-time state validated, was rejected or the storage threw.
  // It is best effort: a failure is reported through the storage-error
  // outcome and the controller still treats this as a post-logout return.
  try {
    setSilentSsoSuppression(options.storage);
  } catch {
    outcome = 'storage-error';
  }

  try {
    // Drop the one-time state from the address bar and current history entry
    // while preserving any router state object.
    options.history.replaceState(options.history.state, '', '/');
  } catch {
    // Navigation cleanup failure is not worth a provider-facing error; the
    // state value is never forwarded to the API regardless.
  }

  return { kind: 'post-logout', outcome };
}
