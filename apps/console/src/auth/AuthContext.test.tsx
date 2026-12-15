import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGate } from '../AuthGate.js';
import { ThemeProvider } from '../theme/ThemeContext.js';
import { AuthProvider, useAuth } from './AuthContext.js';
import { AuthController, type AuthControllerOptions } from './AuthController.js';
import { FakeKeycloak, MemoryAuthStorage, deferred } from '../test/auth-fakes.js';

function Probe() {
  const { status, user, isDevelopmentBypass, client, notice, error } = useAuth();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="user">{user?.username ?? 'none'}</span>
      <span data-testid="dev">{String(isDevelopmentBypass)}</span>
      <span data-testid="notice">{notice ?? 'none'}</span>
      <span data-testid="error">{error?.message ?? 'none'}</span>
      <span data-testid="client">{client.constructor.name}</span>
    </div>
  );
}

function makeController(
  overrides: Partial<AuthControllerOptions> = {},
  keycloak = new FakeKeycloak(),
): AuthController {
  return new AuthController({
    env: { DEV: true },
    storage: new MemoryAuthStorage(),
    createKeycloak: () => keycloak,
    bootstrap: { kind: 'standard' },
    randomToken: () => 'token',
    isLocalStorageAvailable: () => true,
    dispatchPopState: () => undefined,
    setTimer: () => 1,
    clearTimer: () => undefined,
    ...overrides,
  });
}

function renderProbe(controller: AuthController) {
  return render(
    <MemoryRouter initialEntries={['/events']}>
      <AuthProvider controller={controller}>
        <Probe />
      </AuthProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('AuthProvider (development bypass)', () => {
  it('starts authenticated as a labelled development user without Keycloak', () => {
    const controller = makeController({ forceDevelopmentBypass: true });
    renderProbe(controller);

    expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
    expect(screen.getByTestId('user')).toHaveTextContent('development-user');
    expect(screen.getByTestId('dev')).toHaveTextContent('true');
    expect(screen.getByTestId('notice')).toHaveTextContent(
      'development-bypass',
    );
  });

  it('shows the development-only bypass note on the signed-out bypass sign-in screen', async () => {
    // A bypass controller that has signed out locally: still a development
    // bypass session, but the provider status is unauthenticated so the
    // sign-in screen must render the bypass warning instead of the explorer.
    const snapshot = {
      status: 'unauthenticated' as const,
      user: null,
      error: null,
      notice: 'signed-out' as const,
      isDevelopmentBypass: true,
      dataEpoch: 0,
    };
    const start = vi.fn();
    const controller = {
      subscribe: () => () => undefined,
      getSnapshot: () => snapshot,
      getAccessToken: () => null,
      handlePageShow: vi.fn(),
      handlePopState: vi.fn(),
      start,
      login: vi.fn(),
      logout: vi.fn(),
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
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(
      /Development-only bypass/i,
    );
    expect(
      screen.getByRole('button', { name: 'Continue as development user' }),
    ).toBeEnabled();
    expect(start).toHaveBeenCalled();
  });

  it('does not honour the forced bypass in a production build', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_BUILD_TARGET', 'production');
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => false;

    const controller = new AuthController({
      forceDevelopmentBypass: true,
      createKeycloak: () => keycloak,
      bootstrap: { kind: 'standard' },
      storage: new MemoryAuthStorage(),
      setTimer: () => 1,
      clearTimer: () => undefined,
      dispatchPopState: () => undefined,
    });
    renderProbe(controller);

    expect(screen.getByTestId('dev')).toHaveTextContent('false');
    expect(screen.getByTestId('user')).toHaveTextContent('none');
  });
});

describe('AuthProvider states', () => {
  it('shows the loading state while initialization is pending', () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = () => new Promise<boolean>(() => undefined);
    const controller = makeController({}, keycloak);

    render(
      <MemoryRouter initialEntries={['/events']}>
        <AuthProvider controller={controller}>
          <AuthGate />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      screen.getByText('Connecting to identity provider…'),
    ).toBeInTheDocument();
  });

  it('shows the sign-in screen with a sanitized notice', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => false;
    const controller = makeController(
      { bootstrap: { kind: 'callback' } },
      keycloak,
    );

    render(
      <ThemeProvider initialTheme="light">
        <MemoryRouter initialEntries={['/auth/callback']}>
          <AuthProvider controller={controller}>
            <AuthGate />
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'this sign-in request is missing, already used or expired',
    );
    expect(
      screen.getByRole('button', { name: 'Sign in with Keycloak' }),
    ).toBeEnabled();
  });

  it('shows a sanitized error state with a retry action', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => {
      throw new Error('connect ECONNREFUSED http://127.0.0.1:8180');
    };
    const controller = makeController({}, keycloak);

    render(
      <MemoryRouter initialEntries={['/events']}>
        <AuthProvider controller={controller}>
          <AuthGate />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole('heading', {
        name: 'Authentication unavailable',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/ECONNREFUSED|127\.0\.0\.1:8180/),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('renders the protected shell when authenticated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => {
      keycloak.authenticate('reader');
      return true;
    };
    const controller = makeController({}, keycloak);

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
      await screen.findByRole('heading', { name: 'Audit Events' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Sign in' }),
    ).not.toBeInTheDocument();
  });
});

describe('single-flight initialization', () => {
  it('calls Keycloak init exactly once under StrictMode double effects', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => false;

    render(
      <StrictMode>
        <AuthProvider createKeycloak={() => keycloak} bootstrap={{ kind: 'standard' }} storage={new MemoryAuthStorage()}>
          <Probe />
        </AuthProvider>
      </StrictMode>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated'),
    );
    expect(keycloak.initCalls).toHaveLength(1);
  });

  it('coalesces repeated start calls into a single init', async () => {
    const keycloak = new FakeKeycloak();
    const first = deferred<boolean>();
    let call = 0;
    keycloak.initImpl = () => {
      call += 1;
      return call === 1 ? first.promise : Promise.resolve(false);
    };
    const controller = makeController({}, keycloak);

    controller.start();
    controller.start();
    first.resolve(false);

    await waitFor(() =>
      expect(controller.getSnapshot().status).toBe('unauthenticated'),
    );
    expect(keycloak.initCalls).toHaveLength(1);
  });

  it('exposes a stable API client across rerenders', () => {
    const controller = makeController({ forceDevelopmentBypass: true });
    const { rerender } = renderProbe(controller);
    const first = screen.getByTestId('client').textContent;

    rerender(
      <MemoryRouter initialEntries={['/events']}>
        <AuthProvider controller={controller}>
          <Probe />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('client').textContent).toBe(first);
  });
});

function InteractiveProbe() {
  const { login, logout, client } = useAuth();
  return (
    <div>
      <button type="button" onClick={login}>
        ctx-login
      </button>
      <button type="button" onClick={logout}>
        ctx-logout
      </button>
      <button
        type="button"
        onClick={() => {
          void client.listEvents().catch(() => undefined);
        }}
      >
        ctx-fetch
      </button>
    </div>
  );
}

describe('provider wiring', () => {
  it('forwards popstate/pageshow, login/logout and injected storage', async () => {
    const controller = makeController({
      forceDevelopmentBypass: true,
      storage: new MemoryAuthStorage(),
    });
    render(
      <MemoryRouter initialEntries={['/events']}>
        <AuthProvider controller={controller}>
          <InteractiveProbe />
        </AuthProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'ctx-login' }));
    expect(controller.getSnapshot().status).toBe('authenticated');
    fireEvent.click(screen.getByRole('button', { name: 'ctx-logout' }));
    await waitFor(() =>
      expect(controller.getSnapshot().status).toBe('unauthenticated'),
    );

    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    window.dispatchEvent(new PopStateEvent('popstate'));
    await waitFor(() =>
      expect(controller.getSnapshot().dataEpoch).toBeGreaterThan(0),
    );
  });

  it('routes a persistent API 401 through refresh, one retry and sign-in', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => {
      keycloak.authenticate('reader');
      return true;
    };
    keycloak.updateTokenImpl = async () => true;
    const controller = makeController({}, keycloak);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ title: 'Unauthorized', status: 401 }), {
          status: 401,
          headers: { 'content-type': 'application/problem+json' },
        }),
      ),
    );

    render(
      <MemoryRouter initialEntries={['/events']}>
        <AuthProvider controller={controller}>
          <InteractiveProbe />
        </AuthProvider>
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(controller.getSnapshot().status).toBe('authenticated'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'ctx-fetch' }));
    await waitFor(() =>
      expect(controller.getSnapshot().status).toBe('unauthenticated'),
    );
    expect(keycloak.updateTokenCalls).toEqual([-1]);
    expect(keycloak.loginCalls).toHaveLength(1);
  });

  it('throws when useAuth is used outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(
      'useAuth must be used within an AuthProvider',
    );
  });
});
