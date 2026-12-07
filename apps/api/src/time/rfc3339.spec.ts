import { describe, expect, it } from 'vitest';
import { parseRfc3339 } from './rfc3339.js';

describe('parseRfc3339', () => {
  it('returns the UTC microsecond text and a millisecond Date', () => {
    const parsed = parseRfc3339('2026-12-05T17:30:00.123456789+03:30', 'occurredAt');
    expect(parsed.utcMicros).toBe('2026-12-05T14:00:00.123456Z');
    expect(parsed.date.toISOString()).toBe('2026-12-05T14:00:00.123Z');
  });

  it('uses a generic field name by default', () => {
    expect(() => parseRfc3339('not-a-timestamp')).toThrow(
      'timestamp is not an RFC 3339 timestamp',
    );
  });

  it('truncates sub-microsecond digits without rounding', () => {
    expect(parseRfc3339('2026-12-05T09:41:00.999999999Z').utcMicros).toBe(
      '2026-12-05T09:41:00.999999Z',
    );
  });

  it.each([
    ['an out-of-range component', '2026-13-01T00:00:00Z'],
    ['an invalid calendar date', '2025-02-29T00:00:00Z'],
    ['an out-of-range offset', '2026-01-01T00:00:00+24:00'],
  ])('rejects %s with the field name', (_label, value) => {
    expect(() => parseRfc3339(value, 'from')).toThrow(/^from /);
  });
});
