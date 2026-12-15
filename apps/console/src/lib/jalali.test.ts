import { describe, expect, it } from 'vitest';
import {
  GREGORIAN_MONTH_NAMES_EN,
  GREGORIAN_MONTH_NAMES_FA,
  JALALI_MONTH_NAMES_EN,
  JALALI_MONTH_NAMES_FA,
  WEEKDAYS_SAT_FIRST_EN,
  WEEKDAYS_SAT_FIRST_FA,
  WEEKDAYS_SUN_FIRST_EN,
  WEEKDAYS_SUN_FIRST_FA,
  daysInGregorianMonth,
  daysInJalaliMonth,
  formatGregorianWallClock,
  formatJalaliDateTime,
  gregorianDayOfWeek,
  gregorianToJalali,
  isJalaliLeapYear,
  jalaliDayOfWeek,
  jalaliToGregorian,
  normalizeDigits,
  parseGregorianDateTime,
  parseJalaliDateTime,
  toPersianDigits,
} from './jalali.js';

function icuPersianDate(gy: number, gm: number, gd: number): {
  jy: number;
  jm: number;
  jd: number;
} {
  const parts = new Intl.DateTimeFormat('en-u-ca-persian', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date(Date.UTC(gy, gm - 1, gd)));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return {
    jy: Number(map['year']),
    jm: Number(map['month']),
    jd: Number(map['day']),
  };
}

describe('jalali calendar engine', () => {
  it('exposes complete month and weekday tables', () => {
    expect(JALALI_MONTH_NAMES_FA).toHaveLength(12);
    expect(JALALI_MONTH_NAMES_EN).toHaveLength(12);
    expect(GREGORIAN_MONTH_NAMES_FA).toHaveLength(12);
    expect(GREGORIAN_MONTH_NAMES_EN).toHaveLength(12);
    expect(WEEKDAYS_SAT_FIRST_FA).toHaveLength(7);
    expect(WEEKDAYS_SAT_FIRST_EN).toHaveLength(7);
    expect(WEEKDAYS_SUN_FIRST_EN).toHaveLength(7);
    expect(WEEKDAYS_SUN_FIRST_FA).toHaveLength(7);
  });

  it('matches ICU Persian calendar across 1970-2050 and leap boundaries', () => {
    for (let gy = 1970; gy <= 2050; gy += 1) {
      for (const [gm, gd] of [
        [1, 1],
        [3, 19],
        [3, 20],
        [3, 21],
        [6, 21],
        [9, 23],
        [12, 31],
      ] as const) {
        const converted = gregorianToJalali(gy, gm, gd);
        const expected = icuPersianDate(gy, gm, gd);
        expect(converted).toEqual(expected);

        const roundTrip = jalaliToGregorian(
          converted.jy,
          converted.jm,
          converted.jd,
        );
        expect(roundTrip).toEqual({ gy, gm, gd });
      }
    }

    // Cover high-break, post-break, and rare leap-cycle offsets.
    expect(jalaliToGregorian(5, 1, 1)).toEqual({ gy: 626, gm: 3, gd: 22 });
    expect(jalaliToGregorian(1242, 1, 1)).toEqual({ gy: 1863, gm: 3, gd: 21 });
    expect(jalaliToGregorian(1700, 1, 1)).toEqual({ gy: 2321, gm: 3, gd: 21 });
    expect(jalaliToGregorian(3200, 1, 1)).toEqual({ gy: 3821, gm: 3, gd: 21 });
    expect(gregorianToJalali(2025, 1, 15)).toEqual({ jy: 1403, jm: 10, jd: 26 });
    expect(gregorianToJalali(2026, 1, 15)).toEqual({ jy: 1404, jm: 10, jd: 25 });
    expect(isJalaliLeapYear(1403)).toBe(true);
    expect(isJalaliLeapYear(1404)).toBe(false);
    expect(isJalaliLeapYear(1408)).toBe(true);
    expect(isJalaliLeapYear(1375)).toBe(true);
    expect(isJalaliLeapYear(1370)).toBe(true);
  });

  it('computes month lengths and weekdays accurately', () => {
    expect(daysInJalaliMonth(1405, 1)).toBe(31);
    expect(daysInJalaliMonth(1405, 7)).toBe(30);
    expect(daysInJalaliMonth(1403, 12)).toBe(30);
    expect(daysInJalaliMonth(1405, 12)).toBe(29);
    expect(daysInGregorianMonth(2024, 2)).toBe(29);
    expect(daysInGregorianMonth(2026, 2)).toBe(28);

    // 2026-12-14 is Monday (Gregorian Sunday-based 1, Jalali Saturday-based 2).
    expect(gregorianDayOfWeek(2026, 12, 14)).toBe(1);
    const jal = gregorianToJalali(2026, 12, 14);
    expect(jalaliDayOfWeek(jal.jy, jal.jm, jal.jd)).toBe(2);
  });

  it('normalizes Persian/Arabic digits and formats/parses date-times', () => {
    expect(normalizeDigits('۱۴۰۵/۰۹/۲۳ ٠٨:٠٥')).toBe('1405/09/23 08:05');
    expect(toPersianDigits('1405/09/23 14:30')).toBe('۱۴۰۵/۰۹/۲۳ ۱۴:۳۰');

    expect(parseJalaliDateTime('۱۴۰۵/۰۹/۲۳ ۱۴:۳۰')).toEqual({
      jy: 1405,
      jm: 9,
      jd: 23,
      hour: 14,
      minute: 30,
    });
    expect(parseJalaliDateTime('1403-12-30')).toEqual({
      jy: 1403,
      jm: 12,
      jd: 30,
      hour: 0,
      minute: 0,
    });
    expect(parseJalaliDateTime('1405/12/30 12:00')).toBeNull();
    expect(parseJalaliDateTime('invalid')).toBeNull();
    expect(parseJalaliDateTime('1405/13/01 10:00')).toBeNull();

    expect(parseGregorianDateTime('2026-12-14T14:30')).toEqual({
      gy: 2026,
      gm: 12,
      gd: 14,
      hour: 14,
      minute: 30,
    });
    expect(parseGregorianDateTime('2026/02/28')).toEqual({
      gy: 2026,
      gm: 2,
      gd: 28,
      hour: 0,
      minute: 0,
    });
    expect(parseGregorianDateTime('2026-02-29T10:00')).toBeNull();
    expect(parseGregorianDateTime('not-a-date')).toBeNull();

    expect(
      formatJalaliDateTime({ jy: 1405, jm: 9, jd: 23, hour: 14, minute: 5 }),
    ).toBe('۱۴۰۵/۰۹/۲۳ ۱۴:۰۵');
    expect(
      formatJalaliDateTime(
        { jy: 1405, jm: 9, jd: 23, hour: 14, minute: 5 },
        false,
      ),
    ).toBe('1405/09/23 14:05');
    expect(
      formatGregorianWallClock({
        gy: 2026,
        gm: 12,
        gd: 14,
        hour: 9,
        minute: 5,
      }),
    ).toBe('2026-12-14T09:05');
  });
});
