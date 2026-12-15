/**
 * Pure-TypeScript Solar Hijri (Jalali) <-> Gregorian calendar engine.
 *
 * Uses the standard astronomical/33-cycle Julian Day Number (JDN) conversion
 * matching Iran's official calendar and ICU `en-u-ca-persian` across modern
 * eras, with zero external runtime dependencies.
 */

export interface JalaliDate {
  readonly jy: number;
  readonly jm: number;
  readonly jd: number;
}

export interface GregorianDate {
  readonly gy: number;
  readonly gm: number;
  readonly gd: number;
}

export interface JalaliDateTime extends JalaliDate {
  readonly hour: number;
  readonly minute: number;
}

export interface GregorianDateTime extends GregorianDate {
  readonly hour: number;
  readonly minute: number;
}

export const JALALI_MONTH_NAMES_FA = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

export const JALALI_MONTH_NAMES_EN = [
  'Farvardin',
  'Ordibehesht',
  'Khordad',
  'Tir',
  'Mordad',
  'Shahrivar',
  'Mehr',
  'Aban',
  'Azar',
  'Dey',
  'Bahman',
  'Esfand',
] as const;

export const GREGORIAN_MONTH_NAMES_FA = [
  'ژانویه',
  'فوریه',
  'مارس',
  'آوریل',
  'مه',
  'ژوئن',
  'ژوئیه',
  'اوت',
  'سپتامبر',
  'اکتبر',
  'نوامبر',
  'دسامبر',
] as const;

export const GREGORIAN_MONTH_NAMES_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const WEEKDAYS_SAT_FIRST_FA = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'] as const;
export const WEEKDAYS_SAT_FIRST_EN = [
  'Sa',
  'Su',
  'Mo',
  'Tu',
  'We',
  'Th',
  'Fr',
] as const;
export const WEEKDAYS_SUN_FIRST_EN = [
  'Su',
  'Mo',
  'Tu',
  'We',
  'Th',
  'Fr',
  'Sa',
] as const;
export const WEEKDAYS_SUN_FIRST_FA = ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش'] as const;

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'] as const;

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097,
  2192, 2262, 2324, 2394, 2456, 3178,
] as const;

const JALALI_DATETIME_PATTERN =
  /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2}))?$/;
const GREGORIAN_DATETIME_PATTERN =
  /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2}))?$/;

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - Math.trunc(a / b) * b;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function pad4(value: number): string {
  return String(value).padStart(4, '0');
}

/** Normalize Persian (`۰-۹`) and Arabic-Indic (`٠-٩`) numerals to ASCII digits. */
export function normalizeDigits(value: string): string {
  return value.replace(/[\u06F0-\u06F9\u0660-\u0669]/g, (char) => {
    const code = char.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

/** Convert ASCII digits (`0-9`) in a string or number into Persian digits (`۰-۹`). */
export function toPersianDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)]!);
}

interface JalaliCalInfo {
  readonly leap: number;
  readonly gy: number;
  readonly march: number;
}

function jalCal(jy: number): JalaliCalInfo {
  const gy = jy + 621;
  let leapJ = -14;
  let jp: number = JALALI_BREAKS[0];
  let jump = 0;

  for (let i = 1; i < JALALI_BREAKS.length; i += 1) {
    const jm = JALALI_BREAKS[i]!;
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) {
    leap = 4;
  }

  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): GregorianDate {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const gd = div(mod(i, 153), 5) + 1;
  const gm = mod(div(i, 153), 12) + 1;
  const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
  return { gy, gm, gd };
}

function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

function d2j(jdn: number): JalaliDate {
  const gy = d2g(jdn).gy;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;
  let jm: number;
  let jd: number;

  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + div(k, 31);
      jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

/** Return true if the given Solar Hijri (Jalali) year is a leap year (Esfand has 30 days). */
export function isJalaliLeapYear(jy: number): boolean {
  return jalCal(jy).leap === 0;
}

/** Return the number of days in a Jalali month (`1`–`12`). */
export function daysInJalaliMonth(jy: number, jm: number): number {
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isJalaliLeapYear(jy) ? 30 : 29;
}

/** Return the number of days in a Gregorian month (`1`–`12`). */
export function daysInGregorianMonth(gy: number, gm: number): number {
  return new Date(Date.UTC(gy, gm, 0)).getUTCDate();
}

/** Convert a Solar Hijri (Jalali) date to a Gregorian date. */
export function jalaliToGregorian(
  jy: number,
  jm: number,
  jd: number,
): GregorianDate {
  return d2g(j2d(jy, jm, jd));
}

/** Convert a Gregorian date to a Solar Hijri (Jalali) date. */
export function gregorianToJalali(
  gy: number,
  gm: number,
  gd: number,
): JalaliDate {
  return d2j(g2d(gy, gm, gd));
}

/** Return the weekday index for a Jalali date where Saturday = 0 and Friday = 6. */
export function jalaliDayOfWeek(jy: number, jm: number, jd: number): number {
  const { gy, gm, gd } = jalaliToGregorian(jy, jm, jd);
  const sunBased = new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay();
  return (sunBased + 1) % 7;
}

/** Return the weekday index for a Gregorian date where Sunday = 0 and Saturday = 6. */
export function gregorianDayOfWeek(gy: number, gm: number, gd: number): number {
  return new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay();
}

function isInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * Parse a Jalali date or date-time string (`YYYY/MM/DD HH:mm` or `YYYY/MM/DD`)
 * accepting Persian, Arabic-Indic, or ASCII digits. Defaults missing time to `00:00`.
 */
export function parseJalaliDateTime(raw: string): JalaliDateTime | null {
  const normalized = normalizeDigits(raw.trim());
  const match = JALALI_DATETIME_PATTERN.exec(normalized);
  if (match === null) return null;
  const jy = Number(match[1]);
  const jm = Number(match[2]);
  const jd = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  if (
    !isInRange(jy, 1200, 1600) ||
    !isInRange(jm, 1, 12) ||
    !isInRange(jd, 1, daysInJalaliMonth(jy, jm)) ||
    !isInRange(hour, 0, 23) ||
    !isInRange(minute, 0, 59)
  ) {
    return null;
  }
  return { jy, jm, jd, hour, minute };
}

/**
 * Parse a Gregorian wall-clock string (`YYYY-MM-DDTHH:mm`, `YYYY-MM-DD HH:mm`,
 * or `YYYY/MM/DD`). Defaults missing time to `00:00`.
 */
export function parseGregorianDateTime(raw: string): GregorianDateTime | null {
  const normalized = normalizeDigits(raw.trim());
  const match = GREGORIAN_DATETIME_PATTERN.exec(normalized);
  if (match === null) return null;
  const gy = Number(match[1]);
  const gm = Number(match[2]);
  const gd = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  if (
    !isInRange(gy, 1900, 2200) ||
    !isInRange(gm, 1, 12) ||
    !isInRange(gd, 1, daysInGregorianMonth(gy, gm)) ||
    !isInRange(hour, 0, 23) ||
    !isInRange(minute, 0, 59)
  ) {
    return null;
  }
  return { gy, gm, gd, hour, minute };
}

/** Format Jalali date-time parts as `YYYY/MM/DD HH:mm` (Persian or ASCII digits). */
export function formatJalaliDateTime(
  parts: JalaliDateTime,
  persianDigits = true,
): string {
  const formatted = `${pad4(parts.jy)}/${pad2(parts.jm)}/${pad2(parts.jd)} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
  return persianDigits ? toPersianDigits(formatted) : formatted;
}

/** Format Gregorian date-time parts as canonical `YYYY-MM-DDTHH:mm`. */
export function formatGregorianWallClock(parts: GregorianDateTime): string {
  return `${pad4(parts.gy)}-${pad2(parts.gm)}-${pad2(parts.gd)}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
}
