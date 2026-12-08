import { describe, expect, it } from 'vitest';
import {
  localDateTimeToUtc,
  parseLocalDateTime,
  toDateTimeLocalValue,
} from './date-time.js';

const NEW_YORK = 'America/New_York';

describe('parseLocalDateTime', () => {
  it('parses a valid wall-clock value', () => {
    expect(parseLocalDateTime('2026-12-08T09:05')).toEqual({
      year: 2026,
      month: 12,
      day: 8,
      hour: 9,
      minute: 5,
    });
  });

  it.each([
    '2026-12-08',
    '2026-12-08T09:05:00',
    '2026-13-08T09:05',
    '2026-02-30T09:05',
    '2026-12-08T24:00',
    '2026-12-08T09:60',
    'not-a-date',
  ])('rejects %s', (value) => {
    expect(parseLocalDateTime(value)).toBeNull();
  });
});

describe('localDateTimeToUtc', () => {
  it('converts a normal New York winter wall time to UTC', () => {
    expect(localDateTimeToUtc('2026-01-15T09:30', NEW_YORK)).toEqual({
      ok: true,
      utc: '2026-01-15T14:30:00.000Z',
      local: '2026-01-15T09:30',
      exactUtc: '2026-01-15T14:30:00.000Z',
    });
  });

  it('converts a normal New York summer wall time to UTC', () => {
    expect(localDateTimeToUtc('2026-07-15T09:30', NEW_YORK)).toEqual({
      ok: true,
      utc: '2026-07-15T13:30:00.000Z',
      local: '2026-07-15T09:30',
      exactUtc: '2026-07-15T13:30:00.000Z',
    });
  });

  it('rejects the 2026 spring-forward nonexistent time', () => {
    expect(localDateTimeToUtc('2026-03-08T02:30', NEW_YORK)).toEqual({
      ok: false,
      reason: 'nonexistent',
    });
  });

  it('resolves the 2026 fall-back ambiguous time to the earlier UTC occurrence', () => {
    expect(localDateTimeToUtc('2026-11-01T01:30', NEW_YORK)).toEqual({
      ok: true,
      utc: '2026-11-01T05:30:00.000Z',
      local: '2026-11-01T01:30',
      exactUtc: '2026-11-01T05:30:00.000Z',
    });
  });

  it('handles both sides of the spring-forward transition', () => {
    expect(localDateTimeToUtc('2026-03-08T01:30', NEW_YORK)).toMatchObject({
      ok: true,
      utc: '2026-03-08T06:30:00.000Z',
    });
    expect(localDateTimeToUtc('2026-03-08T03:30', NEW_YORK)).toMatchObject({
      ok: true,
      utc: '2026-03-08T07:30:00.000Z',
    });
  });

  it('treats UTC as an identity wall clock', () => {
    expect(localDateTimeToUtc('2026-12-08T12:00', 'UTC')).toMatchObject({
      ok: true,
      utc: '2026-12-08T12:00:00.000Z',
    });
  });

  it('rejects malformed and invalid calendar values', () => {
    expect(localDateTimeToUtc('2026-02-30T09:00', NEW_YORK)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(localDateTimeToUtc('2026-12-08', NEW_YORK)).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects an invalid timezone as invalid input', () => {
    expect(localDateTimeToUtc('2026-12-08T09:00', 'Not/A_Zone')).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });
});

describe('toDateTimeLocalValue', () => {
  it('formats an absolute instant in the target timezone', () => {
    expect(toDateTimeLocalValue('2026-12-08T14:30:00.000Z', NEW_YORK)).toBe(
      '2026-12-08T09:30',
    );
  });

  it('formats the fall-back ambiguity using the earlier occurrence', () => {
    expect(toDateTimeLocalValue('2026-11-01T05:30:00.000Z', NEW_YORK)).toBe(
      '2026-11-01T01:30',
    );
  });

  it('returns an empty string for invalid input', () => {
    expect(toDateTimeLocalValue('not-a-date', NEW_YORK)).toBe('');
    expect(toDateTimeLocalValue('2026-12-08T14:30:00.000Z', 'Not/A_Zone')).toBe(
      '',
    );
  });
});
