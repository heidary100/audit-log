/**
 * Console runtime configuration.
 *
 * The values below are the documented **development-only** fixtures used by the
 * isolated Keycloak realm in `infra/keycloak/audit-dev-realm.json`. They are
 * non-secret synthetic values, never production configuration (decision O7
 * remains open). Production builds reject the development realm/client,
 * placeholder values, loopback/non-HTTPS Keycloak URLs and the bypass flag.
 */

export const DEFAULT_API_BASE_URL = '';
export const DEVELOPMENT_KEYCLOAK_URL = 'http://127.0.0.1:8180';
export const DEVELOPMENT_KEYCLOAK_REALM = 'audit-dev';
export const DEVELOPMENT_KEYCLOAK_CLIENT_ID = 'audit-console';
export const CONSOLE_DEVELOPMENT_ORIGIN = 'http://127.0.0.1:5174';

export interface KeycloakSettings {
  url: string;
  realm: string;
  clientId: string;
}

/**
 * The subset of Vite environment variables the console reads. Declared
 * explicitly so configuration predicates are unit-testable without mutating
 * `import.meta.env` global state.
 */
export interface ConsoleRuntimeEnv {
  VITE_API_BASE_URL?: string | undefined;
  VITE_KEYCLOAK_URL?: string | undefined;
  VITE_KEYCLOAK_REALM?: string | undefined;
  VITE_KEYCLOAK_CLIENT_ID?: string | undefined;
  VITE_AUTH_DISABLED?: string | undefined;
  VITE_BUILD_TARGET?: string | undefined;
  DEV?: boolean | undefined;
  PROD?: boolean | undefined;
}

/** A sanitized configuration failure safe to show in the UI and logs. */
export class ConsoleConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConsoleConfigurationError';
  }
}

function orDefault(value: string | undefined, fallback: string): string {
  return value !== undefined && value.length > 0 ? value : fallback;
}

/**
 * The effective production predicate. `VITE_BUILD_TARGET=production` is the
 * primary control; `import.meta.env.PROD` is a secondary fail-closed assertion
 * for an artifact built through an unexpected path. This is deliberately not
 * `NODE_ENV`, which Vite can leave as `development` during a build.
 */
export function isProductionBuild(
  env: ConsoleRuntimeEnv = import.meta.env,
): boolean {
  return env.VITE_BUILD_TARGET === 'production' || env.PROD === true;
}

function rejectApiBase(reason: string): never {
  throw new ConsoleConfigurationError(
    `The console API base URL is not same-origin (${reason}). ` +
      'Set VITE_API_BASE_URL to an empty value or a URL on the console origin.',
  );
}

/**
 * Resolve and validate `VITE_API_BASE_URL`.
 *
 * - empty or a root-relative path is same-origin;
 * - an absolute HTTP(S) URL is accepted only when its origin is exactly the
 *   console origin;
 * - protocol-relative, credentialed, non-HTTP(S), backslash, percent-encoded,
 *   whitespace and ambiguous values are rejected before a request is made.
 *
 * The raw value is never included in an error message.
 */
export function resolveApiBaseUrl(
  rawValue: string | undefined,
  consoleOrigin: string,
): string {
  const raw = rawValue ?? '';
  if (raw === '') return '';
  if (/\s/.test(raw)) rejectApiBase('whitespace is not allowed');
  if (raw.includes('\\')) rejectApiBase('backslashes are not allowed');
  if (raw.includes('%')) rejectApiBase('percent-encoding is not allowed');
  if (raw.includes('?') || raw.includes('#')) {
    rejectApiBase('query strings and fragments are not allowed');
  }
  if (raw.startsWith('//')) rejectApiBase('protocol-relative URLs are not allowed');

  if (raw.startsWith('/')) {
    const normalized = raw.replace(/\/+$/, '');
    return normalized === '' ? '' : normalized;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    rejectApiBase('the value is not an absolute URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    rejectApiBase('only HTTP(S) URLs are allowed');
  }
  if (url.username !== '' || url.password !== '') {
    rejectApiBase('credentials are not allowed');
  }

  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(consoleOrigin).origin;
  } catch {
    rejectApiBase('the console origin is invalid');
  }
  if (url.origin !== expectedOrigin) {
    rejectApiBase('the URL must resolve to the console origin');
  }

  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

/** Base URL of the read-only audit REST API (empty means same-origin). */
export function getApiBaseUrl(
  env: ConsoleRuntimeEnv = import.meta.env,
  consoleOrigin: string = window.location.origin,
): string {
  return resolveApiBaseUrl(env.VITE_API_BASE_URL, consoleOrigin);
}

const PLACEHOLDER_PATTERN =
  /(^|[._-])(example|invalid|placeholder|change[_-]?me|replace[_-]?me|todo|your)([._-]|$)/i;

function isPlaceholderValue(value: string): boolean {
  return PLACEHOLDER_PATTERN.test(value);
}

/**
 * Normalize a hostname for loopback classification: lowercase, drop one
 * trailing dot (an FQDN representation of the same host) and remove IPv6
 * square brackets. The URL parser already lowercases, but callers may pass a
 * raw hostname (for example from discovery metadata).
 */
function normalizeHostname(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (host.endsWith('.')) host = host.slice(0, -1);
  return host;
}

/**
 * True for loopback/unspecified hostnames used by the isolated development
 * fixtures.
 *
 * Accepts `localhost` and any `*.localhost` name (with or without a trailing
 * dot), every `127.*` IPv4 address, `0.0.0.0`, IPv6 `::1`/`::`, and
 * IPv4-mapped IPv6 loopback (`::ffff:127.0.0.1`, normally normalized by the
 * URL parser to `::ffff:7f00:1`).
 *
 * A static URL check cannot resolve DNS aliases such as
 * `127.0.0.1.nip.io`; that remains an operations/DNS residual and no
 * wildcard-DNS policy is invented here.
 */
export function isLoopbackHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (host.length === 0) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '::') return true;
  if (host === '0.0.0.0') return true;
  if (/^127\./.test(host)) return true;
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length);
    return mapped === '7f00:1' || /^127\./.test(mapped);
  }
  return false;
}

/**
 * Fail closed when a production build is configured with development or
 * placeholder values. Error messages name the variable context but never echo
 * the configured value.
 */
export function validateProductionKeycloakSettings(
  settings: KeycloakSettings,
  env: ConsoleRuntimeEnv,
): void {
  if (env.VITE_AUTH_DISABLED === 'true') {
    throw new ConsoleConfigurationError(
      'The development authentication bypass cannot be enabled in a production build.',
    );
  }
  if (
    settings.url.trim() === '' ||
    settings.realm.trim() === '' ||
    settings.clientId.trim() === ''
  ) {
    throw new ConsoleConfigurationError(
      'Production builds require Keycloak URL, realm and client id values.',
    );
  }
  if (settings.realm === DEVELOPMENT_KEYCLOAK_REALM) {
    throw new ConsoleConfigurationError(
      'Production builds must not use the development Keycloak realm.',
    );
  }
  if (settings.clientId === DEVELOPMENT_KEYCLOAK_CLIENT_ID) {
    throw new ConsoleConfigurationError(
      'Production builds must not use the development Keycloak client.',
    );
  }
  if (
    isPlaceholderValue(settings.url) ||
    isPlaceholderValue(settings.realm) ||
    isPlaceholderValue(settings.clientId)
  ) {
    throw new ConsoleConfigurationError(
      'Production builds must not use placeholder Keycloak values.',
    );
  }

  let url: URL;
  try {
    url = new URL(settings.url);
  } catch {
    throw new ConsoleConfigurationError(
      'Production builds require a valid Keycloak URL.',
    );
  }
  if (url.protocol !== 'https:') {
    throw new ConsoleConfigurationError(
      'Production builds require an HTTPS Keycloak URL.',
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new ConsoleConfigurationError(
      'Production Keycloak URLs must not contain credentials.',
    );
  }
  if (isLoopbackHostname(url.hostname)) {
    throw new ConsoleConfigurationError(
      'Production builds must not use a loopback Keycloak URL.',
    );
  }
}

/**
 * Keycloak settings. The defaults are the documented development fixtures;
 * production resolution validates them and throws a sanitized error instead of
 * falling back to a development login.
 */
export function getKeycloakSettings(
  env: ConsoleRuntimeEnv = import.meta.env,
): KeycloakSettings {
  const settings: KeycloakSettings = {
    url: orDefault(env.VITE_KEYCLOAK_URL, DEVELOPMENT_KEYCLOAK_URL),
    realm: orDefault(env.VITE_KEYCLOAK_REALM, DEVELOPMENT_KEYCLOAK_REALM),
    clientId: orDefault(
      env.VITE_KEYCLOAK_CLIENT_ID,
      DEVELOPMENT_KEYCLOAK_CLIENT_ID,
    ),
  };
  if (isProductionBuild(env)) {
    validateProductionKeycloakSettings(settings, env);
  }
  return settings;
}

/**
 * The bypass is only *eligible* when the effective build is not a production
 * build and Vite reports a development build (`DEV === true`). A production
 * artifact built with `NODE_ENV=development` can still expose `DEV`, but
 * `VITE_BUILD_TARGET=production` keeps this predicate false (D-M4-18).
 */
export function isDevelopmentBypassAllowed(
  env: ConsoleRuntimeEnv = import.meta.env,
): boolean {
  return !isProductionBuild(env) && env.DEV === true;
}

/**
 * Resolve the development-only authentication bypass.
 *
 * `forced` is the test/tooling prop. It has no effect unless the effective
 * build is a non-production development build, so production code cannot
 * select a development authentication path through it. Runtime selection
 * additionally requires the exact `VITE_AUTH_DISABLED === 'true'` value.
 */
export function resolveDevelopmentBypass(
  forced: boolean,
  env: ConsoleRuntimeEnv = import.meta.env,
): boolean {
  if (!isDevelopmentBypassAllowed(env)) return false;
  return forced || env.VITE_AUTH_DISABLED === 'true';
}

/**
 * Development-only authentication bypass. It is active only in a development
 * build (`DEV`) with the exact `true` flag; production builds always require
 * Keycloak, and a production artifact that sets the flag is rejected by the
 * production configuration guard.
 */
export function isAuthDisabled(
  env: ConsoleRuntimeEnv = import.meta.env,
): boolean {
  return resolveDevelopmentBypass(false, env);
}
