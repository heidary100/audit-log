import { describe, expect, it } from 'vitest';
import { formatTimestamp, localTimeZone } from './timestamps.js';

describe('formatTimestamp', () => {
  it('formats an instant in the requested timezone', () => {
    const newYork = formatTimestamp('2026-12-05T09:50:00.000Z', 'America/New_York');
    expect(newYork).toContain('Dec 5, 2026');
    expect(newYork).toContain('4:50:00');
    expect(newYork).toContain('EST');

    const utc = formatTimestamp('2026-12-05T09:50:00.000Z', 'UTC');
    expect(utc).toContain('9:50:00');
    expect(utc).toContain('UTC');

    const persian = formatTimestamp('2026-12-05T09:50:00.000Z', 'UTC', 'fa-IR');
    expect(persian).toContain('۱۴ آذر ۱۴۰۵');
  });

  it('returns the raw value for an invalid instant', () => {
    expect(formatTimestamp('not-a-date', 'UTC')).toBe('not-a-date');
  });

  it('returns the raw value for an unknown timezone', () => {
    expect(formatTimestamp('2026-12-05T09:50:00.000Z', 'Not/AZone')).toBe(
      '2026-12-05T09:50:00.000Z',
    );
  });

  it('resolves the browser timezone', () => {
    expect(localTimeZone().length).toBeGreaterThan(0);
  });
});
