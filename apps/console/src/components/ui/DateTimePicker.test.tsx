import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext.js';
import type { Language } from '../../i18n/language.js';
import { DateTimePicker } from './DateTimePicker.js';

function ControlledPicker({
  initialValue = '',
  timeZone = 'UTC',
  language = 'fa',
  onValueChange,
}: {
  readonly initialValue?: string;
  readonly timeZone?: string;
  readonly language?: Language;
  readonly onValueChange?: (next: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  return (
    <LanguageProvider initialLanguage={language}>
      <div>
        <label htmlFor="dt-input">Occurred from</label>
        <DateTimePicker
          id="dt-input"
          label="Occurred from"
          value={value}
          timeZone={timeZone}
          onChange={(next) => {
            setValue(next);
            onValueChange?.(next);
          }}
        />
      </div>
    </LanguageProvider>
  );
}

describe('DateTimePicker', () => {
  it('displays and edits Solar Hijri (Jalali) dates in Persian mode and emits canonical Gregorian wall-clock values', () => {
    const onValueChange = vi.fn();
    render(
      <ControlledPicker
        initialValue="2026-12-14T14:30"
        timeZone="UTC"
        language="fa"
        onValueChange={onValueChange}
      />,
    );

    const input = screen.getByLabelText('Occurred from') as HTMLInputElement;
    expect(input.value).toBe('۱۴۰۵/۰۹/۲۳ ۱۴:۳۰');

    // Type another Jalali date in Persian digits.
    fireEvent.change(input, { target: { value: '۱۴۰۵/۰۹/۲۴ ۰۸:۱۵' } });
    expect(onValueChange).toHaveBeenLastCalledWith('2026-12-15T08:15');
    fireEvent.blur(input);
    expect(input.value).toBe('۱۴۰۵/۰۹/۲۴ ۰۸:۱۵');

    // Also accepts canonical ISO input in Persian mode and clears cleanly.
    fireEvent.change(input, { target: { value: '2026-03-08T01:30' } });
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-08T01:30');

    fireEvent.change(input, { target: { value: 'bad-date' } });
    expect(onValueChange).toHaveBeenLastCalledWith('bad-date');

    fireEvent.change(input, { target: { value: '   ' } });
    expect(onValueChange).toHaveBeenLastCalledWith('');
  });

  it('opens the Jalali popover, switches to Gregorian and back, selects day/time, and previews UTC', () => {
    const onValueChange = vi.fn();
    render(
      <ControlledPicker
        initialValue="2026-12-14T14:30"
        timeZone="America/New_York"
        language="fa"
        onValueChange={onValueChange}
      />,
    );

    const trigger = screen.getByRole('button', {
      name: /باز کردن تقویم برای Occurred from/,
    });
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText('2026-12-14T19:30:00.000Z')).toBeInTheDocument();

    // Select day 15 of Azar 1405 (2026-12-06).
    fireEvent.click(screen.getByRole('gridcell', { name: '۱۵' }));
    expect(onValueChange).toHaveBeenLastCalledWith('2026-12-06T14:30');

    // Adjust hour and minute.
    fireEvent.change(screen.getByLabelText('ساعت'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('دقیقه'), { target: { value: '5' } });
    expect(onValueChange).toHaveBeenLastCalledWith('2026-12-06T09:05');

    // Switch popover calendar to Gregorian and back to Jalali.
    fireEvent.click(screen.getByRole('button', { name: 'میلادی' }));
    expect(screen.getByRole('grid', { name: 'دسامبر' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'شمسی' }));
    expect(screen.getByRole('grid', { name: 'آذر' })).toBeInTheDocument();

    // Navigate months and pick month/year selects + Today + Clear.
    fireEvent.click(screen.getByRole('button', { name: 'ماه قبل' }));
    fireEvent.click(screen.getByRole('button', { name: 'ماه بعد' }));
    fireEvent.change(screen.getByLabelText('ماه'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('سال'), { target: { value: '1405' } });
    fireEvent.click(screen.getByRole('button', { name: 'امروز' }));
    expect(onValueChange).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'پاک‌کردن' }));
    expect(onValueChange).toHaveBeenLastCalledWith('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('supports English Gregorian mode, keyboard navigation, Escape focus return, and outside click', () => {
    const onValueChange = vi.fn();
    render(
      <ControlledPicker
        initialValue="2026-03-08T01:30"
        timeZone="America/New_York"
        language="en"
        onValueChange={onValueChange}
      />,
    );

    const input = screen.getByLabelText('Occurred from') as HTMLInputElement;
    expect(input.value).toBe('2026-03-08T01:30');
    fireEvent.change(input, { target: { value: '2026-03-09T04:15' } });
    expect(onValueChange).toHaveBeenLastCalledWith('2026-03-09T04:15');
    fireEvent.change(input, { target: { value: '2026-03-08T01:30' } });

    const trigger = screen.getByRole('button', {
      name: 'Open calendar for Occurred from',
    });
    fireEvent.click(trigger);

    // Switch to Jalali while in English mode to cover EN Jalali month/weekday tables.
    fireEvent.click(screen.getByRole('button', { name: 'Jalali' }));
    expect(screen.getByRole('grid', { name: 'Esfand' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gregorian' }));

    const grid = screen.getByRole('grid', { name: 'March' });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    fireEvent.keyDown(grid, { key: 'PageDown' });
    fireEvent.keyDown(grid, { key: 'PageUp' });
    fireEvent.keyDown(grid, { key: 'Tab' }); // unhandled key stays open

    // Wrap year boundary (January -> PageUp -> December, December -> PageDown -> January).
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '1' } });
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'PageUp' });
    expect(screen.getByLabelText('Month')).toHaveValue('12');
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'PageDown' });
    expect(screen.getByLabelText('Month')).toHaveValue('1');

    // Escape closes dialog and returns focus to trigger.
    fireEvent.keyDown(screen.getByRole('grid'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Reopen, toggle via trigger button, reopen, and dismiss via outside pointerdown + Done.
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    fireEvent.pointerDown(dialog);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('syncs the calendar grid to today when Today is clicked from another year, and clamps focusedDay on short-month select', () => {
    const onValueChange = vi.fn();
    render(
      <ControlledPicker
        initialValue="2025-03-20T08:00"
        timeZone="UTC"
        language="fa"
        onValueChange={onValueChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /باز کردن تقویم/ }));
    // Initial: 2025-03-20 is 1403-12-30 (leap Esfand, 30 days).
    expect(screen.getByLabelText('سال')).toHaveValue('1403');
    expect(screen.getByLabelText('ماه')).toHaveValue('12');
    expect(screen.getByRole('gridcell', { name: '۳۰' })).toHaveAttribute(
      'tabIndex',
      '0',
    );

    // Selecting non-leap year 1404 via year dropdown clamps focusedDay 30 -> 29.
    fireEvent.change(screen.getByLabelText('سال'), { target: { value: '1404' } });
    expect(screen.getByRole('gridcell', { name: '۲۹' })).toHaveAttribute(
      'tabIndex',
      '0',
    );

    // Navigate to Farvardin day 31, then select Esfand via month dropdown -> clamps 31 -> 29.
    fireEvent.change(screen.getByLabelText('ماه'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('gridcell', { name: '۳۱' }));
    fireEvent.change(screen.getByLabelText('ماه'), { target: { value: '12' } });
    expect(screen.getByRole('gridcell', { name: '۲۹' })).toHaveAttribute(
      'tabIndex',
      '0',
    );

    // Click Today from Farvardin 1400 -> grid jumps directly to today's Jalali year/month.
    fireEvent.change(screen.getByLabelText('سال'), { target: { value: '1400' } });
    fireEvent.change(screen.getByLabelText('ماه'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'امروز' }));
    expect(screen.getByLabelText('سال')).not.toHaveValue('1400');
  });

  it('handles RTL arrow navigation, DST nonexistent gap preview, invalid text preview, and invalid timezone fallback', () => {
    const { rerender } = render(
      <ControlledPicker
        initialValue="2026-03-08T02:30"
        timeZone="America/New_York"
        language="fa"
      />,
    );

    const trigger = screen.getByRole('button', {
      name: /باز کردن تقویم/,
    });
    fireEvent.click(trigger);
    expect(
      screen.getByText('این ساعت محلی به‌دلیل تغییر ساعت فصلی وجود ندارد.'),
    ).toBeInTheDocument();

    const grid = screen.getByRole('grid');
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    fireEvent.keyDown(grid, { key: 'Escape' });

    // Switch to invalid value and invalid timezone fallback paths.
    rerender(
      <LanguageProvider initialLanguage="en">
        <DateTimePicker
          id="dt-invalid"
          label="Start"
          value="not-a-valid-date"
          timeZone="Not/AZone"
          ariaInvalid
          onChange={() => undefined}
        />
      </LanguageProvider>,
    );
    const input = screen.getByDisplayValue('not-a-valid-date');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar for Start' }));
    expect(
      screen.getByText('Enter a valid local date and time.'),
    ).toBeInTheDocument();

    // Open popover when value is empty (no UTC preview rendered).
    rerender(
      <LanguageProvider initialLanguage="en">
        <DateTimePicker
          id="dt-empty"
          label="Empty"
          value=""
          timeZone="UTC"
          disabled
          onChange={() => undefined}
        />
      </LanguageProvider>,
    );
    expect(screen.getByRole('button', { name: 'Open calendar for Empty' })).toBeDisabled();

    rerender(
      <LanguageProvider initialLanguage="en">
        <DateTimePicker
          id="dt-empty"
          label="Empty"
          value=""
          timeZone="UTC"
          onChange={() => undefined}
        />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open calendar for Empty' }));
    expect(screen.queryByText('Resolved UTC:')).toBeNull();
  });
});
