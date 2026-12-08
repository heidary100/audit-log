import type { KeycloakInitOptions, KeycloakLoginOptions } from 'keycloak-js';
import type { KeycloakSettings } from '../lib/config.js';

/** Exact pre-registered callback path (D-M4-07). */
export const AUTH_CALLBACK_PATH = '/auth/callback';
/** Exact pre-registered silent-check page path (D-M4-19). */
export const SILENT_CHECK_PATH = '/silent-check-sso.html';
/** Exact post-logout URI path (D-M4-07). */
export const POST_LOGOUT_PATH = '/';

/** The OIDC issuer for the configured Keycloak realm. */
export function keycloakIssuer(settings: KeycloakSettings): string {
  return `${settings.url.replace(/\/+$/, '')}/realms/${encodeURIComponent(settings.realm)}`;
}

export function discoveryUrl(issuer: string): string {
  return `${issuer.replace(/\/+$/, '')}/.well-known/openid-configuration`;
}

/** Absolute, query-free callback redirect URI. */
export function callbackRedirectUri(origin: string): string {
  return `${origin}${AUTH_CALLBACK_PATH}`;
}

export function silentCheckRedirectUri(origin: string): string {
  return `${origin}${SILENT_CHECK_PATH}`;
}

/** Exact post-logout redirect URI (root, no wildcard). */
export function postLogoutRedirectUri(origin: string): string {
  return `${origin}${POST_LOGOUT_PATH}`;
}

/**
 * Keycloak initialization mode.
 *
 * - `silent-check` runs the opportunistic silent SSO check (initial load,
 *   explicit callback).
 * - `minimal` initializes the adapter so explicit login works, but omits
 *   `onLoad`, the silent-check URI and all silent/3p-cookie machinery. It is
 *   used while the tab-scoped suppression flag is set and for rejected
 *   callbacks, so no silent path can create a session.
 */
export type KeycloakInitMode = 'silent-check' | 'minimal';

/**
 * Exact {@link KeycloakInitOptions} used for every initialization.
 *
 * `checkLoginIframe: false` disables the iframe-only session-status check;
 * cross-tab sign-out is detected by the next refresh or 401 instead
 * (`onAuthLogout` is not relied on). `silentCheckSsoFallback: false` keeps the
 * registered silent-check URI even when third-party cookies are reported
 * unsupported. `enableLogging: false` prevents adapter console output.
 */
export function buildKeycloakInitOptions(
  mode: KeycloakInitMode,
  origin: string,
): KeycloakInitOptions {
  const options: KeycloakInitOptions = {
    checkLoginIframe: false,
    silentCheckSsoFallback: false,
    pkceMethod: 'S256',
    responseMode: 'fragment',
    enableLogging: false,
    redirectUri: callbackRedirectUri(origin),
  };
  if (mode === 'minimal') return options;
  return {
    ...options,
    onLoad: 'check-sso',
    silentCheckSsoRedirectUri: silentCheckRedirectUri(origin),
  };
}

/** Login options always pin the exact callback redirect URI. */
export function buildLoginOptions(origin: string): KeycloakLoginOptions {
  return { redirectUri: callbackRedirectUri(origin) };
}
