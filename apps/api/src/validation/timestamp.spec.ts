import { describe, expect, it } from 'vitest';
import { EventValidationError } from './errors.js';
import { normalizeEventOccurredAt, normalizeOccurredAt } from './timestamp.js';

function expectSchemaViolation(action: () => unknown): void {
  try {
    action();
    expect.unreachable('expected SCHEMA_VIOLATION');
  } catch (error) {
    expect(error).toBeInstanceOf(EventValidationError);
    expect((error as EventValidationError).reason).toBe('SCHEMA_VIOLATION');
  }
}

describe('normalizeOccurredAt', () => {
  it.each([
    ['a Z timestamp with milliseconds', '2026-12-05T09:41:00.000Z', '2026-12-05T09:41:00.000000Z'],
    ['a Z timestamp without a fraction', '2026-12-05T11:00:00Z', '2026-12-05T11:00:00.000000Z'],
    ['one fractional digit', '2026-12-05T09:41:00.1Z', '2026-12-05T09:41:00.100000Z'],
    ['six fractional digits', '2026-12-05T09:41:00.100000Z', '2026-12-05T09:41:00.100000Z'],
    ['nine fractional digits', '2026-12-05T09:41:00.123456789Z', '2026-12-05T09:41:00.123456Z'],
    ['all nines without rounding', '2026-12-05T09:41:00.999999999Z', '2026-12-05T09:41:00.999999Z'],
    ['a positive offset', '2026-12-05T17:30:00+03:30', '2026-12-05T14:00:00.000000Z'],
    ['a negative offset', '2026-12-05T04:30:00-05:00', '2026-12-05T09:30:00.000000Z'],
    ['forward date rollover', '2026-12-31T23:30:00+03:30', '2026-12-31T20:00:00.000000Z'],
    ['backward date rollover', '2026-01-01T00:30:00+03:30', '2025-12-31T21:00:00.000000Z'],
    ['a leap day', '2024-02-29T12:00:00Z', '2024-02-29T12:00:00.000000Z'],
    ['the year zero', '0000-01-01T00:00:00Z', '0000-01-01T00:00:00.000000Z'],
  ])('normalizes %s', (_label, source, expected) => {
    expect(normalizeOccurredAt(source)).toBe(expected);
  });

  it('produces a timestamp matching the canonical schema pattern', () => {
    const normalized = normalizeOccurredAt('2026-12-05T17:30:00.123456789+03:30');
    expect(normalized).toMatch(
      /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?(Z|[+-][0-9]{2}:[0-9]{2})$/,
    );
  });

  it.each([
    ['a malformed timestamp', 'not-a-timestamp'],
    ['a missing timezone', '2026-12-05T09:41:00'],
    ['too many fractional digits', '2026-12-05T09:41:00.1234567890Z'],
    ['month zero', '2026-00-01T00:00:00Z'],
    ['month thirteen', '2026-13-01T00:00:00Z'],
    ['day zero', '2026-01-00T00:00:00Z'],
    ['day thirty-two', '2026-01-32T00:00:00Z'],
    ['hour twenty-four', '2026-01-01T24:00:00Z'],
    ['minute sixty', '2026-01-01T00:60:00Z'],
    ['second sixty', '2026-01-01T00:00:60Z'],
    ['a non-leap February 29', '2025-02-29T00:00:00Z'],
    ['April 31', '2026-04-31T00:00:00Z'],
    ['offset hour twenty-four', '2026-01-01T00:00:00+24:00'],
    ['offset minute sixty', '2026-01-01T00:00:00+00:60'],
  ])('rejects %s', (_label, source) => {
    expectSchemaViolation(() => normalizeOccurredAt(source));
  });
});

describe('normalizeEventOccurredAt', () => {
  it('returns a normalized copy without mutating the input', () => {
    const original = {
      occurredAt: '2026-12-05T17:30:00+03:30',
      eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    };
    const normalized = normalizeEventOccurredAt(original) as Record<string, unknown>;

    expect(normalized).not.toBe(original);
    expect(normalized['occurredAt']).toBe('2026-12-05T14:00:00.000000Z');
    expect(original.occurredAt).toBe('2026-12-05T17:30:00+03:30');
  });

  it.each([
    ['a non-object event', 42],
    ['an array event', []],
  ])('rejects %s', (_label, value) => {
    expectSchemaViolation(() => normalizeEventOccurredAt(value as never));
  });

  it.each([
    ['missing', undefined],
    ['non-string', 1],
  ])('rejects a %s occurredAt', (_label, occurredAt) => {
    const event: Record<string, unknown> = {};
    if (occurredAt !== undefined) {
      event['occurredAt'] = occurredAt;
    }
    expectSchemaViolation(() => normalizeEventOccurredAt(event as never));
  });
});
