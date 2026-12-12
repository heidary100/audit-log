/**
 * Development-server configuration shared by `vite.config.ts` and its tests.
 *
 * The host workflow keeps the loopback defaults; the Docker Compose stack
 * overrides them with `DEV_SERVER_HOST=0.0.0.0` and
 * `DEV_API_PROXY_TARGET=http://api:3100`. Values are validated here so a typo
 * fails the dev server with a sanitized error instead of silently binding the
 * wrong interface or proxying to the wrong service.
 *
 * Errors never echo the configured value.
 */

export const DEFAULT_DEV_SERVER_HOST = '127.0.0.1';
export const DEFAULT_API_PROXY_TARGET = 'http://127.0.0.1:3100';

/** Host-development and container/Compose bind hosts only. */
export const ALLOWED_DEV_SERVER_HOSTS = ['127.0.0.1', '0.0.0.0'] as const;

export type DevServerHost = (typeof ALLOWED_DEV_SERVER_HOSTS)[number];

export type EnvironmentValues = Readonly<
  Record<string, string | undefined>
>;

export class DevServerConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DevServerConfigurationError';
  }
}

const INVALID_HOST_MESSAGE =
  'Invalid DEV_SERVER_HOST. The console development server binds only ' +
  '127.0.0.1 (host fallback) or 0.0.0.0 (container/Compose).';

const INVALID_PROXY_TARGET_MESSAGE =
  'Invalid DEV_API_PROXY_TARGET. Expected an absolute HTTP(S) URL with no ' +
  'credentials, query, fragment or path (for example ' +
  'http://127.0.0.1:3100 or http://api:3100).';

/**
 * Raw-syntax guard for the proxy target. The URL parser trims whitespace,
 * turns backslashes into slashes for special schemes, and accepts a bare `?`
 * or `#` as an empty query/fragment; none of those are valid here.
 */
const INVALID_PROXY_TARGET_SYNTAX = /[\s\\?#]/;

function rejectProxyTarget(): never {
  throw new DevServerConfigurationError(INVALID_PROXY_TARGET_MESSAGE);
}

/**
 * Merge Vite's loaded file environment with the process environment.
 *
 * Precedence (highest first): a defined `process.env` value, the Vite-loaded
 * `.env`/`.env.local` value, then the resolver defaults. A defined empty
 * string still overrides a file value; the resolvers then treat it as unset.
 */
export function mergeDevelopmentEnvironment(
  fileEnvironment: EnvironmentValues,
  processEnvironment: EnvironmentValues,
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(fileEnvironment)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  for (const [key, value] of Object.entries(processEnvironment)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

/** Resolve the Vite dev-server bind host; empty or unset means loopback. */
export function resolveDevServerHost(env: EnvironmentValues): DevServerHost {
  const raw = env.DEV_SERVER_HOST;
  if (raw === undefined || raw === '') {
    return DEFAULT_DEV_SERVER_HOST;
  }
  if (raw !== '127.0.0.1' && raw !== '0.0.0.0') {
    throw new DevServerConfigurationError(INVALID_HOST_MESSAGE);
  }
  return raw;
}

/**
 * Resolve the same-origin `/v1` and `/health` proxy target.
 *
 * Empty or unset means the host loopback default. An accepted value is
 * normalized to its origin (no trailing slash). Credentials, query strings,
 * fragments, non-root paths, non-HTTP(S) schemes and ambiguous raw syntax are
 * rejected.
 */
export function resolveApiProxyTarget(env: EnvironmentValues): string {
  const raw = env.DEV_API_PROXY_TARGET;
  if (raw === undefined || raw === '') {
    return DEFAULT_API_PROXY_TARGET;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    rejectProxyTarget();
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    rejectProxyTarget();
  }
  if (url.username !== '' || url.password !== '') {
    rejectProxyTarget();
  }
  if (url.search !== '' || url.hash !== '') {
    rejectProxyTarget();
  }
  if (url.pathname !== '/') {
    rejectProxyTarget();
  }
  if (INVALID_PROXY_TARGET_SYNTAX.test(raw)) {
    rejectProxyTarget();
  }
  return url.origin;
}
