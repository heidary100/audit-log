import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import { ThemeProvider } from '../theme/ThemeContext.js';
import { EventDetailRoute } from './EventDetailRoute.js';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';

function storedEvent(): unknown {
  return {
    receivedAt: '2026-12-05T09:50:00.311Z',
    producerId: 'admin-console',
    redactionApplied: true,
    redactedPaths: ['/change/after/apiKey'],
    event: {
      schemaVersion: '1.0',
      eventId: EVENT_ID,
      occurredAt: '2026-12-05T09:50:00.000Z',
      source: { product: 'admin-console', environment: 'development' },
      category: 'ENTITY',
      action: 'UPDATE',
      outcome: 'SUCCESS',
      actor: { type: 'USER', id: 'actor-1' },
      entity: { type: 'user', id: 'entity-1' },
      change: { after: { apiKey: '[REDACTED]' } },
    },
  };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function problemResponse(status: number, detail?: string): Response {
  return new Response(
    JSON.stringify({ title: 'Problem', status, ...(detail ? { detail } : {}) }),
    {
      status,
      headers: { 'content-type': 'application/problem+json' },
    },
  );
}

function renderDetail(path = `/events/${EVENT_ID}`) {
  return render(
    <ThemeProvider initialTheme="light">
      <AuthProvider forceDevelopmentBypass>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="events/:eventId" element={<EventDetailRoute />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('EventDetailRoute', () => {
  it('validates and loads a stored event by public ID', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse(storedEvent())));
    vi.stubGlobal('fetch', fetchMock);

    renderDetail();

    expect(await screen.findByText('Stored envelope')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/v1/events/${EVENT_ID}`);
    expect(screen.getByText(EVENT_ID)).toBeInTheDocument();
  });

  it('accepts a percent-encoded canonical event ID', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(jsonResponse(storedEvent())));
    vi.stubGlobal('fetch', fetchMock);

    const encoded = Array.from(EVENT_ID)
      .map((character) => `%${character.charCodeAt(0).toString(16)}`)
      .join('');
    renderDetail(`/events/${encoded}`);

    expect(await screen.findByText('Stored envelope')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/v1/events/${EVENT_ID}`);
  });

  it('rejects a malformed identifier locally without a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderDetail('/events/not-a-uuid');

    expect(
      screen.getByRole('heading', { name: 'Invalid event identifier' }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.getAllByRole('link', { name: '← Back to events' })[0],
    ).toHaveAttribute('href', '/events');
  });

  it('rejects an absent route parameter locally', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <ThemeProvider initialTheme="light">
        <AuthProvider forceDevelopmentBypass>
          <MemoryRouter>
            <EventDetailRoute />
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>,
    );
    expect(
      screen.getByRole('heading', { name: 'Invalid event identifier' }),
    ).toBeInTheDocument();
  });

  it('shows a not-found state with a way back', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(problemResponse(404))),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', { name: 'Event not found' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '← Back to events' }).length).toBeGreaterThanOrEqual(1);
  });

  it('shows the authorization-denied state on 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(problemResponse(403))),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', { name: 'Access denied' }),
    ).toBeInTheDocument();
  });

  it('shows the shared sign-in outcome on 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(problemResponse(401))),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', {
        name: 'Development bypass has no bearer token',
      }),
    ).toBeInTheDocument();
  });

  it('shows the bounded rate-limited state on 429', async () => {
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
                'retry-after': '30',
              },
            },
          ),
        ),
      ),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', { name: 'Too many audit requests' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('retry in 30 seconds');
  });

  it('rejects an unexpected response shape without displaying it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({ items: [] }))),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', { name: 'Unexpected event response' }),
    ).toBeInTheDocument();
  });

  it('shows a sanitized server error and retries the request', async () => {
    let call = 0;
    const fetchMock = vi.fn().mockImplementation(() => {
      call += 1;
      return Promise.resolve(
        call === 1 ? problemResponse(500, 'Storage unavailable') : jsonResponse(storedEvent()),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderDetail();
    expect(
      await screen.findByRole('heading', { name: 'Could not load the event' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Storage unavailable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Stored envelope')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows a generic state for an unparseable success response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response('not-json', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', { name: 'Could not load the event' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Unexpected error while loading the event.'),
    ).toBeInTheDocument();
  });

  it('shows the sanitized network state when the API is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    renderDetail();
    expect(
      await screen.findByRole('heading', { name: 'Could not load the event' }),
    ).toBeInTheDocument();
  });

  it('shows a loading state while the request is pending', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(() => undefined)));
    renderDetail();
    expect(await screen.findByText('Loading event…')).toBeInTheDocument();
  });

  it('ignores a success that arrives after unmount', async () => {
    let resolveFetch: ((value: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount, container } = renderDetail();
    await screen.findByText('Loading event…');
    unmount();
    resolveFetch?.(jsonResponse(storedEvent()));
    await Promise.resolve();
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('ignores an error that arrives after unmount', async () => {
    let rejectFetch: ((reason?: unknown) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectFetch = reject;
          }),
      ),
    );
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { unmount, container } = renderDetail();
    await screen.findByText('Loading event…');
    unmount();
    rejectFetch?.(problemResponse(500));
    await Promise.resolve();
    await Promise.resolve();
    expect(container).toBeEmptyDOMElement();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
