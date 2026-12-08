import { UUID_PATTERN } from '../api/types.js';
import type { StoredEvent } from '../api/types.js';

const CANONICAL_UUID = new RegExp(UUID_PATTERN);

/** True for a canonical lowercase UUID as used by public event/batch IDs. */
export function isCanonicalUuid(value: string): boolean {
  return CANONICAL_UUID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Runtime guard for `GET /v1/events/{eventId}`.
 *
 * Only the envelope fields the detail view needs are required. Optional event
 * fields stay optional so older stored rows still render with explicit
 * fallbacks instead of being rejected as malformed.
 */
export function isStoredEventResponse(value: unknown): value is StoredEvent {
  if (!isRecord(value)) return false;
  if (
    typeof value['receivedAt'] !== 'string' ||
    typeof value['producerId'] !== 'string' ||
    typeof value['redactionApplied'] !== 'boolean' ||
    !Array.isArray(value['redactedPaths']) ||
    !value['redactedPaths'].every((path) => typeof path === 'string')
  ) {
    return false;
  }
  const event = value['event'];
  return (
    isRecord(event) &&
    typeof event['eventId'] === 'string' &&
    event['eventId'].length > 0
  );
}
