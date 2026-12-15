import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext.js';
import { ActiveFilters } from './ActiveFilters.js';

const query = {
  filters: {
    category: 'AUTHENTICATION',
    producerId: 'admin-console-dev',
  },
  order: 'receivedAt.asc' as const,
  limit: 100,
};

describe('ActiveFilters', () => {
  it('renders active chips and status, removes one and clears all', () => {
    const onRemove = vi.fn();
    const onClear = vi.fn();
    render(
      <ActiveFilters
        query={query}
        shown={2}
        hasNext
        onRemove={onRemove}
        onClear={onClear}
      />,
    );

    expect(screen.getByText(/Category:/)).toBeInTheDocument();
    expect(screen.getByText(/Producer:/)).toBeInTheDocument();
    expect(screen.getByTestId('event-query-status')).toHaveTextContent(
      'Showing 2 events',
    );
    expect(screen.getByText('More results available')).toBeInTheDocument();
    expect(screen.getByText('receivedAt.asc')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Category filter' }),
    );
    expect(onRemove).toHaveBeenCalledWith('category');

    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('uses the singular event label for one result', () => {
    render(
      <ActiveFilters
        query={{ filters: {}, order: 'occurredAt.desc', limit: 50 }}
        shown={1}
        hasNext={false}
        onRemove={() => undefined}
        onClear={() => undefined}
      />,
    );
    expect(screen.getByTestId('event-query-status')).toHaveTextContent(
      'Showing 1 event',
    );
  });

  it('handles an empty query and terminal page', () => {
    render(
      <ActiveFilters
        query={{ filters: {}, order: 'occurredAt.desc', limit: 50 }}
        shown={0}
        hasNext={false}
        onRemove={() => undefined}
        onClear={() => undefined}
      />,
    );
    expect(screen.getByText('No filters')).toBeInTheDocument();
    expect(screen.getByTestId('event-query-status')).toHaveTextContent(
      'Showing 0 events',
    );
    expect(screen.getByText('Last page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear all filters' })).toBeNull();
  });

  it('formats active date filter chips in the Persian calendar with exact UTC title', () => {
    render(
      <LanguageProvider initialLanguage="fa">
        <ActiveFilters
          query={{
            filters: { from: '2026-12-05T09:50:00.000Z' },
            order: 'occurredAt.desc',
            limit: 50,
          }}
          shown={1}
          hasNext={false}
          timeZone="UTC"
          onRemove={() => undefined}
          onClear={() => undefined}
        />
      </LanguageProvider>,
    );
    expect(screen.getByText(/۱۴ آذر ۱۴۰۵/)).toBeInTheDocument();
    expect(screen.getByTitle('2026-12-05T09:50:00.000Z')).toBeInTheDocument();
  });
});
