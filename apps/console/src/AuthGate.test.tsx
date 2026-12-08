import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGate } from './AuthGate.js';
import { AuthProvider } from './auth/AuthContext.js';
import { AuthController, type AuthControllerOptions } from './auth/AuthController.js';
import { ThemeProvider } from './theme/ThemeContext.js';
import { FakeKeycloak, MemoryAuthStorage, deferred } from './test/auth-fakes.js';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';

function makeController(keycloak: FakeKeycloak): AuthController {
  const options: AuthControllerOptions = {
    env: { DEV: true },
    storage: new MemoryAuthStorage(),
    createKeycloak: () => keycloak,
    bootstrap: { kind: 'standard' },
    randomToken: () => 'token',
    isLocalStorageAvailable: () => true,
    dispatchPopState: () => undefined,
    setTimer: () => 1,
    clearTimer: () => undefined,
  };
  return new AuthController(options);
}

function pageWithEvent(): Response {
  return new Response(
    JSON.stringify({
      items: [
        {
          receivedAt: '2026-01-02T03:04:05.000Z',
          producerId: 'admin-console-dev',
          redactionApplied: false,
          redactedPaths: [],
          event: {
            schemaVersion: '1.0.0',
            eventId: EVENT_ID,
            occurredAt: '2026-01-02T03:04:05.000Z',
            source: { product: 'admin-console', environment: 'development' },
            category: 'AUTHENTICATION',
            action: 'LOGIN',
            outcome: 'SUCCESS',
          },
        },
      ],
      nextCursor: null,
    }),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    },
  );
}

function emptyPage(): Response {
  return new Response(JSON.stringify({ items: [], nextCursor: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AuthGate data epoch', () => {
  it('discards rendered audit data when the data epoch changes', async () => {
    let call = 0;
    const second = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => {
        call += 1;
        return call === 1 ? Promise.resolve(pageWithEvent()) : second.promise;
      }),
    );

    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => {
      keycloak.authenticate('reader');
      return true;
    };
    const controller = makeController(keycloak);

    render(
      <ThemeProvider initialTheme="light">
        <MemoryRouter initialEntries={['/events']}>
          <AuthProvider controller={controller}>
            <AuthGate />
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(await screen.findByText(EVENT_ID)).toBeInTheDocument();

    act(() => {
      controller.handlePopState();
    });

    // The remounted route starts at loading; the previous event row is gone
    // before the revalidated fetch resolves.
    expect(screen.queryByText(EVENT_ID)).not.toBeInTheDocument();
    expect(screen.getByText('Loading audit events…')).toBeInTheDocument();

    await act(async () => {
      second.resolve(emptyPage());
    });
    expect(await screen.findByText('No audit events yet')).toBeInTheDocument();
  });

  it('shows a generic auth error message when no sanitized error is present', () => {
    const snapshot = {
      status: 'error' as const,
      user: null,
      error: null,
      notice: null,
      isDevelopmentBypass: false,
      dataEpoch: 0,
    };
    const controller = {
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
      getAccessToken: () => null,
      handlePageShow: vi.fn(),
      handlePopState: vi.fn(),
      start: vi.fn(),
    } as unknown as AuthController;

    render(
      <ThemeProvider initialTheme="light">
        <MemoryRouter initialEntries={['/events']}>
          <AuthProvider controller={controller}>
            <AuthGate />
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(
      screen.getByText(
        'The identity provider could not be reached. Sign in again.',
      ),
    ).toBeInTheDocument();
  });

  it('retries authentication failure by reloading the page', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => {
      throw new Error('provider unavailable');
    };
    const controller = makeController(keycloak);

    const originalLocation = window.location;
    const reload = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        origin: originalLocation.origin,
        pathname: originalLocation.pathname,
        search: originalLocation.search,
        href: originalLocation.href,
        hash: originalLocation.hash,
        assign: vi.fn(),
        reload,
      },
    });

    try {
      render(
        <ThemeProvider initialTheme="light">
          <MemoryRouter initialEntries={['/events']}>
            <AuthProvider controller={controller}>
              <AuthGate />
            </AuthProvider>
          </MemoryRouter>
        </ThemeProvider>,
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
      expect(reload).toHaveBeenCalledTimes(1);
      expect(
        screen.getByRole('heading', { name: 'Authentication unavailable' }),
      ).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
