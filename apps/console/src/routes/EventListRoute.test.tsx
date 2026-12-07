import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import { ThemeProvider } from '../theme/ThemeContext.js';
import { EventListRoute } from './EventListRoute.js';

function renderList() {
  return render(
    <ThemeProvider initialTheme="light">
      <AuthProvider forceDevelopmentBypass>
        <MemoryRouter initialEntries={['/events']}>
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
});
