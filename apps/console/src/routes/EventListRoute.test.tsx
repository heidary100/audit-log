import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import {
  EVENT_CURSOR_HISTORY_KEY,
  EVENT_CURSOR_QUERY_KEY,
  readEventCursor,
} from '../lib/event-query-state.js';
import { ThemeProvider } from '../theme/ThemeContext.js';
import { EventListRoute } from './EventListRoute.js';

function eventPage(eventId = '11111111-1111-4111-8111-111111111111'): Response {
  return new Response(
    JSON.stringify({
      items: [
        {
          receivedAt: '2026-12-05T09:50:00.311Z',
          producerId: 'admin-console',
          redactionApplied: false,
          redactedPaths: [],
          event: {
            schemaVersion: '1.0',
            eventId,
            occurredAt: '2026-12-05T09:50:00.000Z',
            source: { product: 'admin-console', environment: 'development' },
            category: 'ENTITY',
            action: 'UPDATE',
            outcome: 'SUCCESS',
          },
        },
      ],
      nextCursor: null,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function pageWithNext(
  eventId = '11111111-1111-4111-8111-111111111111',
  nextCursor: string | null = 'next-cursor',
): Response {
  return new Response(
    JSON.stringify({
      items: [
        {
          receivedAt: '2026-12-05T09:50:00.311Z',
          producerId: 'admin-console',
          redactionApplied: false,
          redactedPaths: [],
          event: {
            schemaVersion: '1.0',
            eventId,
            occurredAt: '2026-12-05T09:50:00.000Z',
            source: { product: 'admin-console', environment: 'development' },
            category: 'ENTITY',
            action: 'UPDATE',
            outcome: 'SUCCESS',
          },
        },
      ],
      nextCursor,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function renderList(initialEntries: string[] = ['/events']) {
  return render(
    <ThemeProvider initialTheme="light">
      <AuthProvider forceDevelopmentBypass>
        <MemoryRouter initialEntries={initialEntries}>
          <Routes>
            <Route path="events" element={<EventListRoute />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, '');
});

describe('EventListRoute', () => {
  it('shows the authorization-denied state on 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ title: 'Forbidden', status: 403, detail: 'No role' }),
            { status: 403, headers: { 'content-type': 'application/problem+json' } },
          ),
        ),
      ),
    );

    renderList();

    expect(
      await screen.findByRole('heading', { name: 'Access denied' }),
    ).toBeInTheDocument();
  });

  it('shows the empty state when no events are stored', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ items: [], nextCursor: null }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );

    renderList();

    expect(
      await screen.findByText('No audit events yet'),
    ).toBeInTheDocument();
  });

  it('shows an explicit no-token state for the development bypass on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ title: 'Unauthorized', status: 401 }),
            { status: 401, headers: { 'content-type': 'application/problem+json' } },
          ),
        ),
      ),
    );

    renderList();

    expect(
      await screen.findByRole('heading', {
        name: 'Development bypass has no bearer token',
      }),
    ).toBeInTheDocument();
    // No sign-in prompt loop for the bypass.
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('shows the error state when the API is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    renderList();

    expect(
      await screen.findByRole('heading', { name: 'Could not load audit events' }),
    ).toBeInTheDocument();
  });

  it('renders the event table for a successful page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(eventPage()));

    renderList();

    expect(await screen.findByText('11111111-1111-4111-8111-111111111111')).toBeInTheDocument();
  });

  it('does not forward a cursor or unknown parameter supplied in the URL', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(eventPage()));
    vi.stubGlobal('fetch', fetchMock);

    renderList(['/events?cursor=url-cursor&unknown=1&limit=50']);

    await screen.findByText('11111111-1111-4111-8111-111111111111');
    expect(fetchMock).toHaveBeenCalled();
    const url = new URL(fetchMock.mock.calls[0]?.[0] as string, 'http://127.0.0.1:5174');
    expect(url.searchParams.has('cursor')).toBe(false);
    expect(url.searchParams.has('unknown')).toBe(false);
    expect(url.searchParams.get('limit')).toBe('50');
  });

  it('clears the history-state cursor when the query changes', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(eventPage()));
    vi.stubGlobal('fetch', fetchMock);

    function StateProbe() {
      const location = useLocation();
      return (
        <div data-testid="location-state">{JSON.stringify(location.state)}</div>
      );
    }

    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <EventListRoute />
          <StateProbe />
          <button
            type="button"
            onClick={() => {
              navigate('/events?limit=100');
            }}
          >
            change limit
          </button>
        </>
      );
    }

    render(
      <ThemeProvider initialTheme="light">
        <AuthProvider forceDevelopmentBypass>
          <MemoryRouter
            initialEntries={[
              {
                pathname: '/events',
                search: '?limit=25',
                state: {
                  [EVENT_CURSOR_HISTORY_KEY]: 'history-cursor',
                  [EVENT_CURSOR_QUERY_KEY]: 'limit=25',
                },
              },
            ]}
          >
            <Harness />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );

    await screen.findByText('11111111-1111-4111-8111-111111111111');
    expect(
      new URL(fetchMock.mock.calls[0]?.[0] as string, 'http://127.0.0.1:5174').searchParams.get('cursor'),
    ).toBe('history-cursor');

    fireEvent.click(screen.getByRole('button', { name: 'change limit' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    const nextCall = fetchMock.mock.calls.find((call) => {
      const candidate = new URL(call[0] as string, 'http://127.0.0.1:5174');
      return candidate.searchParams.get('limit') === '100';
    });
    expect(nextCall).toBeDefined();
    const nextUrl = new URL(nextCall?.[0] as string, 'http://127.0.0.1:5174');
    expect(nextUrl.searchParams.get('limit')).toBe('100');
    expect(nextUrl.searchParams.has('cursor')).toBe(false);
    expect(
      readEventCursor(
        JSON.parse(screen.getByTestId('location-state').textContent ?? 'null'),
        'limit=100',
      ),
    ).toBeNull();
  });

  it('drops a cursor preserved by a caller across a query change', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(eventPage()));
    vi.stubGlobal('fetch', fetchMock);

    function StateProbe() {
      const location = useLocation();
      return (
        <div data-testid="location-state">{JSON.stringify(location.state)}</div>
      );
    }

    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <EventListRoute />
          <StateProbe />
          <button
            type="button"
            onClick={() => {
              navigate('/events?category=AUTHENTICATION', {
                state: {
                  [EVENT_CURSOR_HISTORY_KEY]: 'stale-cursor',
                  [EVENT_CURSOR_QUERY_KEY]: '',
                },
              });
            }}
          >
            change query
          </button>
        </>
      );
    }

    render(
      <ThemeProvider initialTheme="light">
        <AuthProvider forceDevelopmentBypass>
          <MemoryRouter
            initialEntries={[
              {
                pathname: '/events',
                state: {
                  [EVENT_CURSOR_HISTORY_KEY]: 'history-cursor',
                  [EVENT_CURSOR_QUERY_KEY]: '',
                },
              },
            ]}
          >
            <Harness />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );

    await screen.findByText('11111111-1111-4111-8111-111111111111');
    fireEvent.click(screen.getByRole('button', { name: 'change query' }));

    await waitFor(() => {
      const changedCalls = fetchMock.mock.calls.filter((call) =>
        new URL(call[0] as string, 'http://127.0.0.1:5174').searchParams.has('category'),
      );
      expect(changedCalls.length).toBeGreaterThan(0);
    });
    const changedCalls = fetchMock.mock.calls.filter((call) =>
      new URL(call[0] as string, 'http://127.0.0.1:5174').searchParams.has('category'),
    );
    for (const call of changedCalls) {
      expect(
        new URL(call[0] as string, 'http://127.0.0.1:5174').searchParams.has('cursor'),
      ).toBe(false);
    }
  });

  it('reads the cursor from the authoritative raw history entry', async () => {
    window.history.replaceState(
      {
        usr: {
          [EVENT_CURSOR_HISTORY_KEY]: 'raw-history-cursor',
          [EVENT_CURSOR_QUERY_KEY]: 'limit=25',
        },
      },
      '',
    );
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(eventPage()));
    vi.stubGlobal('fetch', fetchMock);

    renderList(['/events?limit=25']);

    await screen.findByText('11111111-1111-4111-8111-111111111111');
    const url = new URL(fetchMock.mock.calls[0]?.[0] as string, 'http://127.0.0.1:5174');
    expect(url.searchParams.get('cursor')).toBe('raw-history-cursor');
  });

  it('walks to the next page with a history-state cursor and returns to the first page', async () => {
    let call = 0;
    const fetchMock = vi.fn().mockImplementation(() => {
      call += 1;
      return Promise.resolve(
        call === 1 ? pageWithNext('11111111-1111-4111-8111-111111111111', 'next-cursor') : pageWithNext('22222222-2222-4222-8222-222222222222', null),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderList();

    await screen.findByText('11111111-1111-4111-8111-111111111111');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));

    await screen.findByText('22222222-2222-4222-8222-222222222222');
    const nextCall = fetchMock.mock.calls.find((entry) => {
      const url = new URL(entry[0] as string, 'http://127.0.0.1:5174');
      return url.searchParams.get('cursor') === 'next-cursor';
    });
    expect(nextCall).toBeDefined();
    expect(new URL(nextCall?.[0] as string, 'http://127.0.0.1:5174').searchParams.has('cursor')).toBe(true);
    expect(window.location.search).not.toContain('cursor');

    fireEvent.click(screen.getByRole('button', { name: 'First page' }));
    await waitFor(() => {
      const lastCall = fetchMock.mock.calls.at(-1)?.[0] as string | undefined;
      expect(lastCall).toBeDefined();
      expect(new URL(lastCall as string, 'http://127.0.0.1:5174').searchParams.has('cursor')).toBe(false);
    });
  });

  it('renders the bounded rate-limit state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ title: 'Too many requests', status: 429 }),
            {
              status: 429,
              headers: {
                'content-type': 'application/problem+json',
                'retry-after': '2',
              },
            },
          ),
        ),
      ),
    );

    renderList();
    expect(
      await screen.findByRole('heading', { name: 'Too many audit requests' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('retry in 2 seconds');
  });

  it('renders an invalid-cursor/request recovery state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ title: 'Invalid query', status: 400, detail: 'Invalid cursor' }),
            {
              status: 400,
              headers: { 'content-type': 'application/problem+json' },
            },
          ),
        ),
      ),
    );

    renderList();
    expect(
      await screen.findByRole('heading', { name: 'The audit query was rejected' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('restores cursor state on browser Back/Forward', async () => {
    let call = 0;
    const fetchMock = vi.fn().mockImplementation(() => {
      call += 1;
      return Promise.resolve(
        call % 2 === 1
          ? pageWithNext('11111111-1111-4111-8111-111111111111', 'back-cursor')
          : pageWithNext('22222222-2222-4222-8222-222222222222', null),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    function Harness() {
      const navigate = useNavigate();
      return (
        <>
          <EventListRoute />
          <button type="button" onClick={() => navigate(-1)}>back</button>
          <button type="button" onClick={() => navigate(1)}>forward</button>
        </>
      );
    }

    render(
      <ThemeProvider initialTheme="light">
        <AuthProvider forceDevelopmentBypass>
          <MemoryRouter initialEntries={['/events']}>
            <Harness />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );

    await screen.findByText('11111111-1111-4111-8111-111111111111');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('22222222-2222-4222-8222-222222222222');

    fireEvent.click(screen.getByRole('button', { name: 'back' }));
    await screen.findByText('11111111-1111-4111-8111-111111111111');
    const cursorCallsBeforeForward = fetchMock.mock.calls.filter((entry) => {
      const url = new URL(entry[0] as string, 'http://127.0.0.1:5174');
      return url.searchParams.get('cursor') === 'back-cursor';
    }).length;

    fireEvent.click(screen.getByRole('button', { name: 'forward' }));
    await waitFor(() => {
      const cursorCallsAfterForward = fetchMock.mock.calls.filter((entry) => {
        const url = new URL(entry[0] as string, 'http://127.0.0.1:5174');
        return url.searchParams.get('cursor') === 'back-cursor';
      }).length;
      expect(cursorCallsAfterForward).toBeGreaterThan(cursorCallsBeforeForward);
    });
  });

  it('rejects an invalid limit locally without issuing a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderList(['/events?limit=201']);

    expect(
      await screen.findByRole('heading', { name: 'Invalid audit query' }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
