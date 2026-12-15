import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext.js';
import { DEFAULT_EVENT_QUERY } from '../../lib/event-query-state.js';
import { EventFilterForm } from './EventFilterForm.js';

const NEW_YORK = 'America/New_York';

function renderForm(
  onApply = vi.fn(),
  onClear = vi.fn(),
): ReturnType<typeof render> {
  return render(
    <EventFilterForm
      query={DEFAULT_EVENT_QUERY}
      onApply={onApply}
      onClear={onClear}
      timeZone={NEW_YORK}
    />,
  );
}

describe('EventFilterForm', () => {
  it('renders all canonical filter controls and the pagination controls', () => {
    renderForm();

    for (const label of [
      'Occurred from',
      'Occurred to',
      'Received from',
      'Received to',
      'Category',
      'Action',
      'Outcome',
      'Producer',
      'Source product',
      'Source environment',
      'Actor type',
      'Actor ID',
      'Entity type',
      'Entity ID',
      'Batch ID',
      'Request ID',
      'Correlation ID',
      'Ordering',
      'Page size',
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(
      screen.getByText(/filters and page size are shareable/i),
    ).toBeInTheDocument();
  });

  it('applies a valid query with a custom page size and time range', () => {
    const onApply = vi.fn();
    renderForm(onApply);

    fireEvent.change(screen.getByLabelText('Occurred from'), {
      target: { value: '2026-03-08T01:30' },
    });
    fireEvent.change(screen.getByLabelText('Category'), {
      target: { value: 'AUTHENTICATION' },
    });
    fireEvent.change(screen.getByLabelText('Producer'), {
      target: { value: 'admin-console-dev' },
    });
    fireEvent.change(screen.getByLabelText('Source environment'), {
      target: { value: 'development' },
    });
    fireEvent.change(screen.getByLabelText('Page size'), {
      target: { value: '37' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const state = onApply.mock.calls[0]?.[0] as {
      filters: {
        from?: string;
        category?: string;
        producerId?: string;
        sourceEnvironment?: string;
      };
      limit: number;
    };
    expect(state.filters.from).toBe('2026-03-08T06:30:00.000Z');
    expect(state.filters.category).toBe('AUTHENTICATION');
    expect(state.filters.producerId).toBe('admin-console-dev');
    expect(state.filters.sourceEnvironment).toBe('development');
    expect(state.limit).toBe(37);
  });

  it('shows a DST error and does not apply', () => {
    const onApply = vi.fn();
    renderForm(onApply);

    fireEvent.change(screen.getByLabelText('Occurred from'), {
      target: { value: '2026-03-08T02:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'does not exist because of the daylight-saving transition',
    );
    const occurredFrom = screen.getByLabelText('Occurred from');
    expect(occurredFrom).toHaveAttribute('aria-invalid', 'true');
    expect(occurredFrom.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveAttribute(
      'id',
      occurredFrom.getAttribute('aria-describedby')!,
    );

    // Clear Occurred from and verify Received from links its own error alert too.
    fireEvent.change(occurredFrom, { target: { value: '' } });
    const receivedFrom = screen.getByLabelText('Received from');
    fireEvent.change(receivedFrom, { target: { value: '2026-03-08T02:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(receivedFrom).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveAttribute(
      'id',
      receivedFrom.getAttribute('aria-describedby')!,
    );
  });

  it('shows a page-size error and does not apply', () => {
    const onApply = vi.fn();
    renderForm(onApply);

    fireEvent.change(screen.getByLabelText('Page size'), {
      target: { value: '201' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    expect(onApply).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'between 1 and 200',
    );
  });

  it('shows the visibility-lag note for incremental ordering', () => {
    renderForm();
    expect(
      screen.queryByText(/newest events appear after the ingestion visibility lag/i),
    ).toBeNull();

    fireEvent.change(screen.getByLabelText('Ordering'), {
      target: { value: 'receivedAt.asc' },
    });
    expect(
      screen.getByText(/newest events appear after the ingestion visibility lag/i),
    ).toBeInTheDocument();
  });

  it('clears filters through the clear action', () => {
    const onClear = vi.fn();
    renderForm(vi.fn(), onClear);

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('defaults to the browser timezone when none is injected', () => {
    render(
      <EventFilterForm
        query={DEFAULT_EVENT_QUERY}
        onApply={() => undefined}
        onClear={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Occurred from')).toHaveValue('');
  });

  it('prefills a query in the browser timezone', () => {
    render(
      <EventFilterForm
        query={{
          filters: { from: '2026-03-08T06:30:00.000Z' },
          order: 'occurredAt.desc',
          limit: 50,
        }}
        onApply={() => undefined}
        onClear={() => undefined}
        timeZone={NEW_YORK}
      />,
    );
    expect(screen.getByLabelText('Occurred from')).toHaveValue(
      '2026-03-08T01:30',
    );
  });

  it('applies relative time presets and segmented page-size presets', () => {
    const onApply = vi.fn();
    renderForm(onApply);

    fireEvent.click(screen.getByRole('button', { name: 'Last 15m' }));
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    const preset100 = screen.getByRole('button', { name: '100' });
    const preset50 = screen.getByRole('button', { name: '50' });
    fireEvent.click(preset100);
    expect(preset100).toHaveAttribute('aria-pressed', 'true');
    expect(preset50).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const state = onApply.mock.calls[0]?.[0] as {
      filters: { from?: string; to?: string };
      limit: number;
    };
    expect(state.filters.from).toBeTruthy();
    expect(state.filters.to).toBeTruthy();
    expect(state.limit).toBe(100);
  });

  it('accepts Jalali dates in Persian mode and tracks advanced filter count', () => {
    const onApply = vi.fn();
    render(
      <LanguageProvider initialLanguage="fa">
        <EventFilterForm
          query={DEFAULT_EVENT_QUERY}
          onApply={onApply}
          onClear={() => undefined}
          timeZone="UTC"
        />
      </LanguageProvider>,
    );

    fireEvent.change(screen.getByLabelText('زمان رخداد از'), {
      target: { value: '۱۴۰۵/۰۹/۲۳ ۱۴:۳۰' },
    });
    fireEvent.change(screen.getByLabelText('زمان ثبت از'), {
      target: { value: '۱۴۰۵/۰۹/۲۳ ۱۴:۳۱' },
    });
    fireEvent.change(screen.getByLabelText('شناسه تولیدکننده'), {
      target: { value: 'admin-console-dev' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'اعمال فیلترها' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    const state = onApply.mock.calls[0]?.[0] as {
      filters: { from?: string; receivedFrom?: string; producerId?: string };
    };
    expect(state.filters.from).toBe('2026-12-14T14:30:00.000Z');
    expect(state.filters.receivedFrom).toBe('2026-12-14T14:31:00.000Z');
    expect(state.filters.producerId).toBe('admin-console-dev');
  });
});
