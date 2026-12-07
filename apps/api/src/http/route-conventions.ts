/**
 * Route-path convention: `/v1` controllers declare explicit `v1/...` paths
 * and no global prefix is applied, so `/health/live`, `/health/ready` and
 * `/metrics` stay unversioned (docs/api.md §2).
 */

export const V1_ROUTE_PREFIX = 'v1';
export const V1_ROOT_PATH = '/v1';

const UUID_SEGMENT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PRODUCER_SEGMENT = '[a-z0-9][a-z0-9-]{0,63}';

const KNOWN_V1_GET_PATHS: readonly RegExp[] = [
  /^\/v1\/events$/,
  new RegExp(`^/v1/events/${UUID_SEGMENT}$`),
  new RegExp(`^/v1/producers/${PRODUCER_SEGMENT}/batches/${UUID_SEGMENT}$`),
];

/**
 * Whether a pathname is one of the canonical read endpoints that only
 * supports GET. Used by the catch-all to distinguish 405 from 404 while the
 * concrete query controllers are registered by later work.
 */
export function isKnownV1GetPath(pathname: string): boolean {
  return KNOWN_V1_GET_PATHS.some((pattern) => pattern.test(pathname));
}

export function normalizePathname(raw: string | undefined): string {
  if (raw === undefined) {
    return '';
  }
  const pathname = raw.split('?')[0] as string;
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}
