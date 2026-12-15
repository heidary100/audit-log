import { fireEvent, render, screen, within } from '@testing-library/react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import type { EventQueryResult } from '../hooks/useEventQuery.js';
import { LanguageProvider } from '../i18n/LanguageContext.js';
import { ThemeProvider } from '../theme/ThemeContext.js';
import { EventListRoute } from './EventListRoute.js';

const hook = vi.hoisted(() => ({
  result: null as unknown as EventQueryResult,
}));

vi.mock('../hooks/useEventQuery.js', () => ({
  useEventQuery: () => hook.result,
}));

function queryResult(overrides: Partial<EventQueryResult> = {}): EventQueryResult {
  return {
    status: 'idle',
    page: null,
    error: null,
    isFetching: false,
    cancel: vi.fn(),
    retry: vi.fn(),
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderList(path = '/events') {
  return render(
    <ThemeProvider initialTheme="light">
      <AuthProvider forceDevelopmentBypass>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="events" element={<EventListRoute />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

function locationSearch(): string {
  return screen.getByTestId('location-search').textContent ?? '';
}

describe('EventListRoute query states', () => {
  it('shows the idle loading state without a cancel action', () => {
    hook.result = queryResult({ status: 'idle' });
    renderList();
    expect(screen.getByText('Loading audit events…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel request' })).toBeNull();
  });

  it('cancels a loading request', () => {
    const cancel = vi.fn();
    hook.result = queryResult({ status: 'loading', isFetching: true, cancel });
    renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('renders the timeout state and retries', () => {
    const retry = vi.fn();
    hook.result = queryResult({ status: 'timeout', retry });
    renderList();
    expect(
      screen.getByRole('heading', { name: 'The audit request timed out' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('renders the cancelled state and retries', () => {
    const retry = vi.fn();
    hook.result = queryResult({ status: 'cancelled', retry });
    renderList();
    expect(
      screen.getByRole('heading', { name: 'Audit request cancelled' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('renders a generic error when the typed error is absent', () => {
    hook.result = queryResult({ status: 'error', error: null });
    renderList();
    expect(
      screen.getByText('Unexpected error while loading audit events.'),
    ).toBeInTheDocument();
  });

  it('does not render a page when success carries no page', () => {
    hook.result = queryResult({ status: 'success', page: null });
    renderList();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('does not render an empty table for a zero-item success page', () => {
    hook.result = queryResult({
      status: 'success',
      page: { items: [], nextCursor: null },
    });
    renderList();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('does not render an empty state when no page is attached', () => {
    hook.result = queryResult({ status: 'empty', page: null });
    renderList();
    expect(screen.queryByText('No audit events yet')).toBeNull();
  });

  it('distinguishes the no-record empty state', () => {
    hook.result = queryResult({
      status: 'empty',
      page: { items: [], nextCursor: null },
    });
    renderList();
    expect(screen.getByText('No audit events yet')).toBeInTheDocument();
  });

  it('distinguishes no-match and clears the filters', () => {
    hook.result = queryResult({
      status: 'empty',
      page: { items: [], nextCursor: null },
    });
    renderList('/events?category=AUTHENTICATION');
    expect(screen.getByText('No events matched')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByTestId('event-query-status')).toBeInTheDocument();
  });

  it('shows a local invalid-query state without a request', () => {
    hook.result = queryResult({ status: 'idle' });
    renderList('/events?limit=201');
    expect(
      screen.getByRole('heading', { name: 'Invalid audit query' }),
    ).toBeInTheDocument();
  });

  it('removes unknown parameters from an invalid URL', () => {
    hook.result = queryResult({ status: 'idle' });
    renderList('/events?limit=201&unknown=1');
    expect(
      screen.getByRole('heading', { name: 'Invalid audit query' }),
    ).toBeInTheDocument();
    expect(locationSearch()).toBe('?limit=201');
  });

  it('removes an individual active filter', () => {
    hook.result = queryResult({
      status: 'success',
      page: {
        items: [
          {
            receivedAt: '2026-12-05T09:50:00.311Z',
            producerId: 'admin-console',
            redactionApplied: false,
            redactedPaths: [],
            event: {
              schemaVersion: '1.0',
              eventId: '11111111-1111-4111-8111-111111111111',
              occurredAt: '2026-12-05T09:50:00.000Z',
              source: { product: 'admin-console', environment: 'development' },
              category: 'ENTITY',
              action: 'UPDATE',
              outcome: 'SUCCESS',
            },
          },
        ],
        nextCursor: null,
      },
    });
    renderList('/events?category=ENTITY');
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Category filter' }),
    );
    expect(locationSearch()).not.toContain('category');
    expect(screen.getByTestId('event-query-status')).toBeInTheDocument();
  });

  it('clears filters from both the form and the active-filter bar', () => {
    hook.result = queryResult({
      status: 'empty',
      page: { items: [], nextCursor: null },
    });
    const first = renderList('/events?category=ENTITY');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(locationSearch()).toBe('');
    first.unmount();

    renderList('/events?category=ENTITY');
    fireEvent.click(
      within(
        screen.getByRole('form', {
          name: 'Audit event filters',
          hidden: true,
        }),
      ).getByRole('button', { name: 'Clear filters', hidden: true }),
    );
    expect(locationSearch()).toBe('');
    expect(screen.getByTestId('event-query-status')).toBeInTheDocument();
  });

  it('renders RTL pagination controls cleanly when Persian is active', () => {
    hook.result = queryResult({
      status: 'success',
      page: {
        items: [
          {
            receivedAt: '2026-12-05T09:50:00.311Z',
            producerId: 'admin-console',
            redactionApplied: false,
            redactedPaths: [],
            event: {
              schemaVersion: '1.0',
              eventId: '11111111-1111-4111-8111-111111111111',
              occurredAt: '2026-12-05T09:50:00.000Z',
              source: { product: 'admin-console', environment: 'development' },
              category: 'ENTITY',
              action: 'UPDATE',
              outcome: 'SUCCESS',
            },
          },
        ],
        nextCursor: 'next-1',
      },
    });
    render(
      <LanguageProvider initialLanguage="fa">
        <ThemeProvider initialTheme="light">
          <AuthProvider forceDevelopmentBypass>
            <MemoryRouter initialEntries={['/events']}>
              <Routes>
                <Route path="events" element={<EventListRoute />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      </LanguageProvider>,
    );
    expect(screen.getByRole('button', { name: 'صفحه اول' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeInTheDocument();
  });
});
