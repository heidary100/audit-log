/**
 * Timezone-aware conversion between `datetime-local` wall-clock values and
 * absolute RFC 3339 UTC instants.
 *
 * The console sends UTC to the API but shows the operator their local wall
 * clock. DST gaps are rejected rather than silently normalized; a fall-back
 * ambiguous wall time resolves to the earlier UTC occurrence, as approved by
 * D-M4-03.
 */

const LOCAL_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export interface LocalDateTimeParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

export type LocalDateTimeResult =
  | {
      readonly ok: true;
      /** Canonical RFC 3339 UTC value. */
      readonly utc: string;
      /** Original wall-clock input. */
      readonly local: string;
      /** Exact UTC value for display next to the local value. */
      readonly exactUtc: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'invalid' | 'nonexistent';
    };

function isIntegerInRange(
  value: number,
  min: number,
  max: number,
): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Parse and validate a `YYYY-MM-DDTHH:mm` wall-clock value. */
export function parseLocalDateTime(value: string): LocalDateTimeParts | null {
  const match = LOCAL_DATE_TIME_PATTERN.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (
    !isIntegerInRange(month, 1, 12) ||
    !isIntegerInRange(day, 1, daysInMonth(year, month)) ||
    !isIntegerInRange(hour, 0, 23) ||
    !isIntegerInRange(minute, 0, 59)
  ) {
    return null;
  }
  return { year, month, day, hour, minute };
}

interface ZonedParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

function zonedParts(
  instant: Date,
  timeZone: string,
): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return {
    year: Number(values['year']),
    month: Number(values['month']),
    day: Number(values['day']),
    hour: Number(values['hour']),
    minute: Number(values['minute']),
    second: Number(values['second']),
  };
}

/**
 * The wall-clock offset of `timeZone` at an absolute instant, in milliseconds.
 * Positive values are east of UTC.
 */
function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = zonedParts(instant, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return asUtc - instant.getTime();
}

function sameWallClock(
  parts: ZonedParts,
  expected: LocalDateTimeParts,
): boolean {
  return (
    parts.year === expected.year &&
    parts.month === expected.month &&
    parts.day === expected.day &&
    parts.hour === expected.hour &&
    parts.minute === expected.minute &&
    parts.second === 0
  );
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/** Format an absolute UTC instant as the target timezone's local input value. */
export function toDateTimeLocalValue(
  utcIso: string,
  timeZone: string,
): string {
  const instant = new Date(utcIso);
  if (Number.isNaN(instant.getTime())) return '';
  try {
    const parts = zonedParts(instant, timeZone);
    return `${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(parts.day, 2)}T${pad(parts.hour, 2)}:${pad(parts.minute, 2)}`;
  } catch {
    return '';
  }
}

function uniqueSorted(values: readonly number[]): number[] {
  return [...new Set(values)].sort((left, right) => left - right);
}

/**
 * Resolve a wall-clock value in a timezone.
 *
 * Candidate offsets are sampled around the wall time so both sides of a DST
 * transition are considered. Zero valid candidates means a spring-forward gap;
 * two valid candidates means a fall-back overlap and the earlier UTC instant
 * wins.
 */
export function localDateTimeToUtc(
  value: string,
  timeZone: string,
): LocalDateTimeResult {
  const wall = parseLocalDateTime(value);
  if (wall === null) return { ok: false, reason: 'invalid' };
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0));
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  const wallAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
  );

  const dayMs = 24 * 60 * 60 * 1000;
  const offsets: number[] = [];
  for (const delta of [-2 * dayMs, -dayMs, 0, dayMs, 2 * dayMs]) {
    offsets.push(timeZoneOffsetMs(new Date(wallAsUtc + delta), timeZone));
  }

  const candidates: number[] = [];
  for (const offset of offsets) {
    const candidate = wallAsUtc - offset;
    const parts = zonedParts(new Date(candidate), timeZone);
    if (sameWallClock(parts, wall)) candidates.push(candidate);
  }

  const unique = uniqueSorted(candidates);
  if (unique.length === 0) {
    return { ok: false, reason: 'nonexistent' };
  }

  const utc = new Date(unique[0] as number).toISOString();
  return {
    ok: true,
    utc,
    local: value,
    exactUtc: utc,
  };
}
