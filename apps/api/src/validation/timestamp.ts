import { isJsonObject, type JsonValue } from './json.js';
import { EventValidationError } from './errors.js';
import { parseRfc3339 } from '../time/rfc3339.js';

function invalidTimestamp(message: string): EventValidationError {
  return new EventValidationError('SCHEMA_VIOLATION', message, [
    { path: '/occurredAt', keyword: 'format' },
  ]);
}

/**
 * Normalize an RFC 3339 timestamp to UTC `Z` with exactly six fractional
 * digits. Parsing and calendar validation live in the shared `time/rfc3339`
 * module; M2 ingestion behavior and error classification are unchanged.
 */
export function normalizeOccurredAt(value: string): string {
  try {
    return parseRfc3339(value, 'occurredAt').utcMicros;
  } catch (error) {
    throw invalidTimestamp((error as Error).message);
  }
}

/**
 * Return a shallow copy of the parsed event with `occurredAt` normalized.
 * The parsed event is prototype-safe already; `Object.assign` preserves that.
 */
export function normalizeEventOccurredAt(event: JsonValue): JsonValue {
  if (!isJsonObject(event)) {
    throw invalidTimestamp('Event body must be a JSON object');
  }
  const occurredAt = event['occurredAt'];
  if (typeof occurredAt !== 'string') {
    throw invalidTimestamp('occurredAt must be a string');
  }
  return Object.assign(Object.create(null) as Record<string, JsonValue>, event, {
    occurredAt: normalizeOccurredAt(occurredAt),
  });
}
