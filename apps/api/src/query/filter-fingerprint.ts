import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalizeJson } from '../canonicalization/canonicalize.js';
import { createJsonObject, type JsonObject, type JsonValue } from '../validation/json.js';
import type { ListEventsQuery } from './query-params.js';

/** Distinct domain prefixes prevent cross-protocol reuse of the cursor key. */
export const CURSOR_SIGNATURE_DOMAIN = 'audit-cursor-signature:v1';
export const CURSOR_FILTER_DOMAIN = 'audit-cursor-filter:v1';

const FILTER_FIELDS = [
  'from',
  'to',
  'receivedFrom',
  'receivedTo',
  'category',
  'action',
  'outcome',
  'producerId',
  'sourceProduct',
  'sourceEnvironment',
  'actorType',
  'actorId',
  'entityType',
  'entityId',
  'batchId',
  'requestId',
  'correlationId',
] as const;

/**
 * Canonical normalized filter + ordering representation. Absent filters are
 * omitted (not empty strings), so equivalent requests fingerprint identically.
 * `limit` and `cursor` are deliberately excluded: following a cursor with a
 * different page size must not invalidate it. When `allowedProducerIds` is
 * supplied (`AUDIT_READ_SCOPE=scoped`), it is bound into the fingerprint so a
 * cursor cannot be replayed across different authorization scopes.
 */
export function normalizedQueryFilters(
  query: ListEventsQuery,
  allowedProducerIds?: readonly string[],
): JsonObject {
  const result = createJsonObject();
  result['order'] = query.order;
  for (const field of FILTER_FIELDS) {
    const value = query[field];
    if (value !== undefined) {
      result[field] = value;
    }
  }
  if (allowedProducerIds !== undefined) {
    result['scopeProducers'] = [...allowedProducerIds].sort();
  }
  return result;
}

export function canonicalFilterRepresentation(
  query: ListEventsQuery,
  allowedProducerIds?: readonly string[],
): string {
  return canonicalizeJson(normalizedQueryFilters(query, allowedProducerIds) as JsonValue);
}

/** HMAC-SHA256 keyed fingerprint over the normalized filters and ordering. */
export function fingerprintFilters(
  key: Buffer,
  query: ListEventsQuery,
  allowedProducerIds?: readonly string[],
): string {
  return createHmac('sha256', key)
    .update(CURSOR_FILTER_DOMAIN)
    .update('\u0000')
    .update(canonicalFilterRepresentation(query, allowedProducerIds))
    .digest('base64url');
}

export function fingerprintsEqual(expected: string, actual: string): boolean {
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(actual, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
