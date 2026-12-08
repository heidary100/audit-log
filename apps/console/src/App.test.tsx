import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { AuthProvider } from './auth/AuthContext.js';
import { ThemeProvider } from './theme/ThemeContext.js';

afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
});

it('renders the authenticated shell at the root route', async () => {
  window.history.replaceState({}, '', '/');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ items: [], nextCursor: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );

  render(
    <ThemeProvider initialTheme="light">
      <AuthProvider forceDevelopmentBypass>
        <App />
      </AuthProvider>
    </ThemeProvider>,
  );

  expect(
    await screen.findByRole('heading', { name: 'Audit Events' }),
  ).toBeInTheDocument();
});
