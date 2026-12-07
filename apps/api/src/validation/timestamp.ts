import { EventValidationError } from './errors.js';
import { isJsonObject, type JsonValue } from './json.js';

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

const MICROSECOND_DIGITS = 6;

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function invalidTimestamp(message: string): EventValidationError {
  return new EventValidationError('SCHEMA_VIOLATION', message, [
    { path: '/occurredAt', keyword: 'format' },
  ]);
}

/**
 * Normalize an RFC 3339 timestamp to UTC `Z` with exactly six fractional
 * digits. Sub-microsecond digits are truncated, never rounded. Offset date
 * rollover and leap days are handled by the Date UTC arithmetic; the calendar
 * day is validated against the month's real length first.
 */
export function normalizeOccurredAt(value: string): string {
  const match = TIMESTAMP_PATTERN.exec(value);
  if (match === null) {
    throw invalidTimestamp('occurredAt is not an RFC 3339 timestamp');
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fraction = match[7] ?? '';
  const offset = match[8] as string;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw invalidTimestamp('occurredAt has an out-of-range component');
  }

  const probe = new Date(0);
  probe.setUTCFullYear(year, month, 0);
  if (day > probe.getUTCDate()) {
    throw invalidTimestamp('occurredAt is not a valid calendar date');
  }

  let offsetMinutes = 0;
  if (offset !== 'Z') {
    const offsetHours = Number(offset.slice(1, 3));
    const offsetMinutesPart = Number(offset.slice(4, 6));
    if (offsetHours > 23 || offsetMinutesPart > 59) {
      throw invalidTimestamp('occurredAt has an out-of-range offset');
    }
    const direction = offset.startsWith('+') ? 1 : -1;
    offsetMinutes = direction * (offsetHours * 60 + offsetMinutesPart);
  }

  const milliseconds = Number(`${fraction}000`.slice(0, 3));
  const local = new Date(0);
  local.setUTCFullYear(year, month - 1, day);
  local.setUTCHours(hour, minute, second, milliseconds);

  const utc = new Date(local.getTime() - offsetMinutes * 60_000);
  const microseconds = `${fraction}000000`.slice(0, MICROSECOND_DIGITS);

  return (
    `${pad(utc.getUTCFullYear(), 4)}-${pad(utc.getUTCMonth() + 1, 2)}-${pad(utc.getUTCDate(), 2)}` +
    `T${pad(utc.getUTCHours(), 2)}:${pad(utc.getUTCMinutes(), 2)}:${pad(utc.getUTCSeconds(), 2)}` +
    `.${microseconds}Z`
  );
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
