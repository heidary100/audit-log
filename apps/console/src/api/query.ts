import type { ListEventsParams } from './types.js';
import {
  EVENT_QUERY_PARAM_NAMES,
  LIMIT_MAX,
  LIMIT_MIN,
} from './types.js';

/**
 * Serialize only supplied, non-empty values for the exact canonical
 * `GET /v1/events` parameter set. Unknown keys (including the removed
 * identifier-search parameter) are never emitted.
 */
export function serializeListEventsQuery(
  params?: ListEventsParams,
): string {
  if (params === undefined) return '';

  const search = new URLSearchParams();
  for (const name of EVENT_QUERY_PARAM_NAMES) {
    const value = params[name];
    if (value === undefined || value === null || value === '') continue;
    search.set(name, String(value));
  }

  const query = search.toString();
  return query.length > 0 ? `?${query}` : '';
}

/** Canonical `limit` range: integer between 1 and 200 inclusive. */
export function isValidLimit(value: number): boolean {
  return (
    Number.isInteger(value) && value >= LIMIT_MIN && value <= LIMIT_MAX
  );
}
