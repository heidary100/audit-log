import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useLanguage } from '../../i18n/LanguageContext.js';
import {
  localDateTimeToUtc,
  parseLocalDateTime,
  toDateTimeLocalValue,
} from '../../lib/date-time.js';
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
  jalaliDayOfWeek,
  jalaliToGregorian,
  parseGregorianDateTime,
  parseJalaliDateTime,
  toPersianDigits,
  type GregorianDate,
} from '../../lib/jalali.js';
import { cn } from '../../lib/utils.js';
import { Button } from './Button.js';
import { LtrToken } from './LtrToken.js';

export type CalendarMode = 'jalali' | 'gregorian';

export interface DateTimePickerProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly timeZone: string;
  readonly ariaInvalid?: boolean;
  readonly ariaDescribedBy?: string | undefined;
  readonly disabled?: boolean;
}

interface CalendarGridDay {
  readonly key: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly gregorian: GregorianDate;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildYearRange(
  baseStart: number,
  baseEnd: number,
  activeYear: number,
): number[] {
  const start = Math.min(baseStart, activeYear);
  const end = Math.max(baseEnd, activeYear);
  const years: number[] = [];
  for (let y = start; y <= end; y += 1) {
    years.push(y);
  }
  return years;
}

function todayWallClock(timeZone: string): {
  gy: number;
  gm: number;
  gd: number;
  hour: number;
  minute: number;
} {
  const nowLocal = toDateTimeLocalValue(new Date().toISOString(), timeZone);
  const parsed = parseLocalDateTime(nowLocal);
  if (parsed !== null) {
    return {
      gy: parsed.year,
      gm: parsed.month,
      gd: parsed.day,
      hour: parsed.hour,
      minute: parsed.minute,
    };
  }
  const now = new Date();
  return {
    gy: now.getUTCFullYear(),
    gm: now.getUTCMonth() + 1,
    gd: now.getUTCDate(),
    hour: now.getUTCHours(),
    minute: now.getUTCMinutes(),
  };
}

/**
 * Interactive Solar Hijri (Jalali) and Gregorian date-time picker.
 *
 * Emits canonical Gregorian wall-clock strings (`YYYY-MM-DDTHH:mm`) or raw
 * draft input so `D-M4-03` DST gap rejection and overlap resolution continue
 * cleanly through `localDateTimeToUtc`.
 */
export function DateTimePicker({
  id,
  label,
  value,
  onChange,
  timeZone,
  ariaInvalid = false,
  ariaDescribedBy,
  disabled = false,
}: DateTimePickerProps) {
  const { language, direction, t } = useLanguage();
  const dialogId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dayButtonRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const [open, setOpen] = useState(false);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [calendarOverride, setCalendarOverride] = useState<CalendarMode | null>(
    null,
  );
  const calendarMode: CalendarMode =
    calendarOverride ?? (language === 'fa' ? 'jalali' : 'gregorian');

  const today = useMemo(() => todayWallClock(timeZone), [timeZone]);
  const selectedParts = useMemo(() => parseLocalDateTime(value), [value]);

  const activeAnchor = useMemo(() => {
    if (selectedParts !== null) {
      return {
        gy: selectedParts.year,
        gm: selectedParts.month,
        gd: selectedParts.day,
        hour: selectedParts.hour,
        minute: selectedParts.minute,
      };
    }
    return { gy: today.gy, gm: today.gm, gd: today.gd, hour: 0, minute: 0 };
  }, [selectedParts, today]);

  const [viewPeriod, setViewPeriod] = useState<{ year: number; month: number }>(
    () => {
      if (calendarMode === 'jalali') {
        const j = gregorianToJalali(
          activeAnchor.gy,
          activeAnchor.gm,
          activeAnchor.gd,
        );
        return { year: j.jy, month: j.jm };
      }
      return { year: activeAnchor.gy, month: activeAnchor.gm };
    },
  );
  const [focusedDay, setFocusedDay] = useState<number>(() =>
    calendarMode === 'jalali'
      ? gregorianToJalali(activeAnchor.gy, activeAnchor.gm, activeAnchor.gd).jd
      : activeAnchor.gd,
  );

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (
        containerRef.current !== null &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function syncViewToDate(
    mode: CalendarMode,
    date: { readonly gy: number; readonly gm: number; readonly gd: number },
  ) {
    if (mode === 'jalali') {
      const j = gregorianToJalali(date.gy, date.gm, date.gd);
      setViewPeriod({ year: j.jy, month: j.jm });
      setFocusedDay(j.jd);
    } else {
      setViewPeriod({ year: date.gy, month: date.gm });
      setFocusedDay(date.gd);
    }
  }

  function syncViewToAnchor(mode: CalendarMode) {
    syncViewToDate(mode, activeAnchor);
  }

  function updateViewPeriod(year: number, month: number) {
    const maxDay =
      calendarMode === 'jalali'
        ? daysInJalaliMonth(year, month)
        : daysInGregorianMonth(year, month);
    setViewPeriod({ year, month });
    setFocusedDay((current) => Math.min(current, maxDay));
  }

  function openPopover() {
    syncViewToAnchor(calendarMode);
    setOpen(true);
  }

  function switchCalendarMode(nextMode: CalendarMode) {
    setCalendarOverride(nextMode);
    syncViewToAnchor(nextMode);
  }

  function closePopover(restoreFocus: boolean) {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }

  const displayInputValue = useMemo(() => {
    if (editingText !== null) return editingText;
    if (value === '') return '';
    if (language === 'fa' && selectedParts !== null) {
      const j = gregorianToJalali(
        selectedParts.year,
        selectedParts.month,
        selectedParts.day,
      );
      return formatJalaliDateTime(
        {
          jy: j.jy,
          jm: j.jm,
          jd: j.jd,
          hour: selectedParts.hour,
          minute: selectedParts.minute,
        },
        true,
      );
    }
    return value;
  }, [editingText, language, selectedParts, value]);

  function handleTextChange(raw: string) {
    if (raw.trim() === '') {
      setEditingText(null);
      onChange('');
      return;
    }

    if (language === 'fa') {
      const jalaliParsed = parseJalaliDateTime(raw);
      if (jalaliParsed !== null) {
        const g = jalaliToGregorian(
          jalaliParsed.jy,
          jalaliParsed.jm,
          jalaliParsed.jd,
        );
        setEditingText(raw);
        onChange(
          formatGregorianWallClock({
            ...g,
            hour: jalaliParsed.hour,
            minute: jalaliParsed.minute,
          }),
        );
        return;
      }
      const isoFallback = parseGregorianDateTime(raw);
      if (isoFallback !== null) {
        setEditingText(raw);
        onChange(formatGregorianWallClock(isoFallback));
        return;
      }
      setEditingText(raw);
      onChange(raw);
      return;
    }

    setEditingText(null);
    onChange(raw);
  }

  function emitDateTime(greg: GregorianDate, hour: number, minute: number) {
    setEditingText(null);
    onChange(
      formatGregorianWallClock({
        gy: greg.gy,
        gm: greg.gm,
        gd: greg.gd,
        hour,
        minute,
      }),
    );
  }

  const monthNames =
    calendarMode === 'jalali'
      ? language === 'fa'
        ? JALALI_MONTH_NAMES_FA
        : JALALI_MONTH_NAMES_EN
      : language === 'fa'
        ? GREGORIAN_MONTH_NAMES_FA
        : GREGORIAN_MONTH_NAMES_EN;

  const weekdayLabels =
    calendarMode === 'jalali'
      ? language === 'fa'
        ? WEEKDAYS_SAT_FIRST_FA
        : WEEKDAYS_SAT_FIRST_EN
      : language === 'fa'
        ? WEEKDAYS_SUN_FIRST_FA
        : WEEKDAYS_SUN_FIRST_EN;

  const daysInViewMonth =
    calendarMode === 'jalali'
      ? daysInJalaliMonth(viewPeriod.year, viewPeriod.month)
      : daysInGregorianMonth(viewPeriod.year, viewPeriod.month);

  const firstWeekdayOffset =
    calendarMode === 'jalali'
      ? jalaliDayOfWeek(viewPeriod.year, viewPeriod.month, 1)
      : gregorianDayOfWeek(viewPeriod.year, viewPeriod.month, 1);

  const gridWeeks = useMemo(() => {
    const cells: Array<CalendarGridDay | null> = [];
    for (let i = 0; i < firstWeekdayOffset; i += 1) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInViewMonth; day += 1) {
      const gregorian =
        calendarMode === 'jalali'
          ? jalaliToGregorian(viewPeriod.year, viewPeriod.month, day)
          : { gy: viewPeriod.year, gm: viewPeriod.month, gd: day };
      cells.push({
        key: `${viewPeriod.year}-${viewPeriod.month}-${day}`,
        year: viewPeriod.year,
        month: viewPeriod.month,
        day,
        gregorian,
      });
    }
    const weeks: Array<Array<CalendarGridDay | null>> = [];
    for (let i = 0; i < cells.length; i += 7) {
      weeks.push(cells.slice(i, i + 7));
    }
    return weeks;
  }, [
    calendarMode,
    daysInViewMonth,
    firstWeekdayOffset,
    viewPeriod.month,
    viewPeriod.year,
  ]);

  const years =
    calendarMode === 'jalali'
      ? buildYearRange(1395, 1420, viewPeriod.year)
      : buildYearRange(2020, 2040, viewPeriod.year);

  const todayGregorian: GregorianDate = { gy: today.gy, gm: today.gm, gd: today.gd };
  const selectedGregorian: GregorianDate | null =
    selectedParts === null
      ? null
      : {
          gy: selectedParts.year,
          gm: selectedParts.month,
          gd: selectedParts.day,
        };

  function shiftMonth(delta: number) {
    let nextMonth = viewPeriod.month + delta;
    let nextYear = viewPeriod.year;
    while (nextMonth < 1) {
      nextMonth += 12;
      nextYear -= 1;
    }
    while (nextMonth > 12) {
      nextMonth -= 12;
      nextYear += 1;
    }
    updateViewPeriod(nextYear, nextMonth);
  }

  function handleGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePopover(true);
      return;
    }
    if (event.key === 'PageUp') {
      event.preventDefault();
      shiftMonth(-1);
      return;
    }
    if (event.key === 'PageDown') {
      event.preventDefault();
      shiftMonth(1);
      return;
    }

    let deltaDays = 0;
    if (event.key === 'ArrowRight') {
      deltaDays = direction === 'rtl' ? -1 : 1;
    } else if (event.key === 'ArrowLeft') {
      deltaDays = direction === 'rtl' ? 1 : -1;
    } else if (event.key === 'ArrowDown') {
      deltaDays = 7;
    } else if (event.key === 'ArrowUp') {
      deltaDays = -7;
    } else {
      return;
    }

    event.preventDefault();
    const nextDay = Math.max(
      1,
      Math.min(daysInViewMonth, focusedDay + deltaDays),
    );
    setFocusedDay(nextDay);
    dayButtonRefs.current.get(nextDay)?.focus();
  }

  const formatNum = (num: number | string) =>
    language === 'fa' ? toPersianDigits(num) : String(num);

  const utcPreview =
    value !== '' ? localDateTimeToUtc(value, timeZone) : null;

  return (
    <div ref={containerRef} className="relative">
      <div
        className={cn(
          'flex h-9 w-full items-center overflow-hidden rounded-lg border border-input bg-card shadow-2xs transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring',
          ariaInvalid && 'border-destructive focus-within:ring-destructive',
          disabled && 'opacity-50',
        )}
      >
        <input
          id={id}
          type="text"
          dir="ltr"
          disabled={disabled}
          value={displayInputValue}
          placeholder={
            language === 'fa'
              ? t('datePicker.placeholderFa')
              : t('datePicker.placeholderEn')
          }
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          onChange={(event) => handleTextChange(event.target.value)}
          onBlur={() => setEditingText(null)}
          className="h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/65"
        />
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-label={t('datePicker.open', { label })}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? dialogId : undefined}
          onClick={() => (open ? closePopover(false) : openPopover())}
          className="inline-flex h-full w-8 shrink-0 cursor-pointer items-center justify-center border-s border-border/70 bg-surface-elevated/60 text-muted-foreground transition-colors hover:bg-surface-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none"
        >
          <Calendar width={15} height={15} aria-hidden="true" />
        </button>
      </div>

      {open ? (
        <div
          id={dialogId}
          role="dialog"
          aria-label={t('datePicker.dialogLabel', { label })}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              closePopover(true);
            }
          }}
          className="absolute start-0 top-11 z-30 w-[19.5rem] rounded-xl border border-border bg-card p-3 shadow-lg"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-border pb-2">
            <div className="inline-flex rounded-lg bg-muted p-0.5">
              <button
                type="button"
                aria-pressed={calendarMode === 'jalali'}
                onClick={() => switchCalendarMode('jalali')}
                className={cn(
                  'cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                  calendarMode === 'jalali'
                    ? 'bg-card text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t('datePicker.calendarJalali')}
              </button>
              <button
                type="button"
                aria-pressed={calendarMode === 'gregorian'}
                onClick={() => switchCalendarMode('gregorian')}
                className={cn(
                  'cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                  calendarMode === 'gregorian'
                    ? 'bg-card text-foreground shadow-2xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t('datePicker.calendarGregorian')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                emitDateTime(todayGregorian, activeAnchor.hour, activeAnchor.minute);
                syncViewToDate(calendarMode, todayGregorian);
              }}
              className="cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium text-primary hover:bg-accent"
            >
              {t('datePicker.today')}
            </button>
          </div>

          <div className="mb-2 flex items-center justify-between gap-1.5">
            <button
              type="button"
              aria-label={t('datePicker.prevMonth')}
              onClick={() => shiftMonth(-1)}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-border text-foreground hover:bg-surface-elevated"
            >
              {direction === 'rtl' ? (
                <ChevronRight width={14} height={14} aria-hidden="true" />
              ) : (
                <ChevronLeft width={14} height={14} aria-hidden="true" />
              )}
            </button>

            <div className="flex flex-1 items-center gap-1">
              <select
                aria-label={t('datePicker.month')}
                value={viewPeriod.month}
                onChange={(event) =>
                  updateViewPeriod(viewPeriod.year, Number(event.target.value))
                }
                className="h-7 flex-1 rounded-md border border-border bg-surface-elevated px-1.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {monthNames.map((name, index) => (
                  <option key={name} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label={t('datePicker.year')}
                value={viewPeriod.year}
                onChange={(event) =>
                  updateViewPeriod(Number(event.target.value), viewPeriod.month)
                }
                className="h-7 w-20 rounded-md border border-border bg-surface-elevated px-1.5 text-xs text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {years.map((yearOption) => (
                  <option key={yearOption} value={yearOption}>
                    {formatNum(yearOption)}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              aria-label={t('datePicker.nextMonth')}
              onClick={() => shiftMonth(1)}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-border text-foreground hover:bg-surface-elevated"
            >
              {direction === 'rtl' ? (
                <ChevronLeft width={14} height={14} aria-hidden="true" />
              ) : (
                <ChevronRight width={14} height={14} aria-hidden="true" />
              )}
            </button>
          </div>

          <div
            role="grid"
            aria-label={monthNames[viewPeriod.month - 1]}
            onKeyDown={handleGridKeyDown}
            className="select-none"
          >
            <div role="row" className="mb-1 grid grid-cols-7 text-center">
              {weekdayLabels.map((wd) => (
                <div
                  key={wd}
                  role="columnheader"
                  className="py-1 text-[10px] font-semibold text-muted-foreground"
                >
                  {wd}
                </div>
              ))}
            </div>
            <div className="space-y-0.5">
              {gridWeeks.map((week, weekIndex) => (
                <div key={`week-${weekIndex}`} role="row" className="grid grid-cols-7 gap-0.5">
                  {week.map((cell, dayIndex) => {
                    if (cell === null) {
                      return (
                        <span
                          key={`pad-${weekIndex}-${dayIndex}`}
                          role="gridcell"
                          aria-hidden="true"
                        />
                      );
                    }
                    const isSelected =
                      selectedGregorian !== null &&
                      selectedGregorian.gy === cell.gregorian.gy &&
                      selectedGregorian.gm === cell.gregorian.gm &&
                      selectedGregorian.gd === cell.gregorian.gd;
                    const isToday =
                      todayGregorian.gy === cell.gregorian.gy &&
                      todayGregorian.gm === cell.gregorian.gm &&
                      todayGregorian.gd === cell.gregorian.gd;

                    return (
                      <button
                        key={cell.key}
                        ref={(el) => {
                          if (el !== null) dayButtonRefs.current.set(cell.day, el);
                          else dayButtonRefs.current.delete(cell.day);
                        }}
                        type="button"
                        role="gridcell"
                        aria-selected={isSelected}
                        tabIndex={cell.day === focusedDay ? 0 : -1}
                        onClick={() => {
                          setFocusedDay(cell.day);
                          emitDateTime(
                            cell.gregorian,
                            activeAnchor.hour,
                            activeAnchor.minute,
                          );
                        }}
                        className={cn(
                          'flex h-8 w-full cursor-pointer items-center justify-center rounded-md text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          isSelected
                            ? 'bg-primary font-semibold text-primary-foreground'
                            : isToday
                              ? 'border border-primary/50 bg-accent/60 font-medium text-accent-foreground hover:bg-accent'
                              : 'text-foreground hover:bg-surface-elevated',
                        )}
                      >
                        {formatNum(cell.day)}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2.5">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock width={13} height={13} aria-hidden="true" />
              <select
                aria-label={t('datePicker.hour')}
                value={activeAnchor.hour}
                onChange={(event) =>
                  emitDateTime(
                    { gy: activeAnchor.gy, gm: activeAnchor.gm, gd: activeAnchor.gd },
                    Number(event.target.value),
                    activeAnchor.minute,
                  )
                }
                className="h-7 rounded-md border border-border bg-surface-elevated px-1.5 text-xs text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {formatNum(pad2(h))}
                  </option>
                ))}
              </select>
              <span>:</span>
              <select
                aria-label={t('datePicker.minute')}
                value={activeAnchor.minute}
                onChange={(event) =>
                  emitDateTime(
                    { gy: activeAnchor.gy, gm: activeAnchor.gm, gd: activeAnchor.gd },
                    activeAnchor.hour,
                    Number(event.target.value),
                  )
                }
                className="h-7 rounded-md border border-border bg-surface-elevated px-1.5 text-xs text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {Array.from({ length: 60 }, (_, m) => (
                  <option key={m} value={m}>
                    {formatNum(pad2(m))}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setEditingText(null);
                  onChange('');
                  closePopover(true);
                }}
              >
                <X width={13} height={13} aria-hidden="true" />
                {t('datePicker.clear')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => closePopover(true)}
              >
                {t('datePicker.done')}
              </Button>
            </div>
          </div>

          {utcPreview !== null ? (
            <div className="mt-2 rounded-lg border border-border/80 bg-surface-elevated px-2.5 py-1.5 text-[11px]">
              {utcPreview.ok ? (
                <div className="flex flex-wrap items-center justify-between gap-1 text-muted-foreground">
                  <span>{t('datePicker.utcPreview')}</span>
                  <LtrToken className="text-[11px] text-foreground">
                    {utcPreview.exactUtc}
                  </LtrToken>
                </div>
              ) : (
                <p className="text-destructive">
                  {utcPreview.reason === 'nonexistent'
                    ? t('datePicker.dstNonexistent')
                    : t('filters.error.invalidLocalDateTime')}
                </p>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
