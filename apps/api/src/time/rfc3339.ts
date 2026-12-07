/**
 * Strict RFC 3339 parsing and calendar validation shared by ingestion
 * validation and the (future) query parameter parser.
 *
 * The UTC microsecond representation is the canonical comparison value;
 * a `Date` (millisecond precision) is returned only for callers that need
 * it. Sub-microsecond digits are truncated, never rounded. Offsets and leap
 * days are validated before any storage/query use.
 */

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

const MICROSECOND_DIGITS = 6;

export interface ParsedTimestamp {
  /** Canonical UTC `Z` representation with exactly six fractional digits. */
  readonly utcMicros: string;
  /** Millisecond-precision Date for callers that need epoch arithmetic. */
  readonly date: Date;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function fail(field: string, suffix: string): never {
  throw new Error(`${field} ${suffix}`);
}

export function parseRfc3339(value: string, field = 'timestamp'): ParsedTimestamp {
  const match = TIMESTAMP_PATTERN.exec(value);
  if (match === null) {
    fail(field, 'is not an RFC 3339 timestamp');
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
    fail(field, 'has an out-of-range component');
  }

  const probe = new Date(0);
  probe.setUTCFullYear(year, month, 0);
  if (day > probe.getUTCDate()) {
    fail(field, 'is not a valid calendar date');
  }

  let offsetMinutes = 0;
  if (offset !== 'Z') {
    const offsetHours = Number(offset.slice(1, 3));
    const offsetMinutesPart = Number(offset.slice(4, 6));
    if (offsetHours > 23 || offsetMinutesPart > 59) {
      fail(field, 'has an out-of-range offset');
    }
    const direction = offset.startsWith('+') ? 1 : -1;
    offsetMinutes = direction * (offsetHours * 60 + offsetMinutesPart);
  }

  const milliseconds = Number(`${fraction}000`.slice(0, 3));
  const local = new Date(0);
  local.setUTCFullYear(year, month - 1, day);
  local.setUTCHours(hour, minute, second, milliseconds);

  const date = new Date(local.getTime() - offsetMinutes * 60_000);
  const microseconds = `${fraction}000000`.slice(0, MICROSECOND_DIGITS);

  const utcMicros =
    `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}` +
    `T${pad(date.getUTCHours(), 2)}:${pad(date.getUTCMinutes(), 2)}:${pad(date.getUTCSeconds(), 2)}` +
    `.${microseconds}Z`;

  return { utcMicros, date };
}
