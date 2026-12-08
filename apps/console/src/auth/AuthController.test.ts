import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Keycloak from 'keycloak-js';
import { ConsoleConfigurationError } from '../lib/config.js';
import {
  AuthController,
  type AuthControllerOptions,
} from './AuthController.js';
import {
  AUTH_STORAGE_KEYS,
  consumeLogoutState,
  isSilentSsoSuppressed,
  setSilentSsoSuppression,
  writeLoginTransaction,
  writeLogoutState,
  writePendingLogin,
} from './storage.js';
import {
  FakeBrowser,
  FakeKeycloak,
  MemoryAuthStorage,
  deferred,
} from '../test/auth-fakes.js';

const NOW = 1_000_000;
const ORIGIN = 'http://127.0.0.1:5174';
const ISSUER = 'http://127.0.0.1:8180/realms/audit-dev';
const ENDPOINT = `${ISSUER}/protocol/openid-connect/logout`;

interface Harness {
  controller: AuthController;
  storage: MemoryAuthStorage;
  keycloak: FakeKeycloak;
  browser: FakeBrowser;
  timers: Map<number, () => void>;
  fireTimers: () => void;
  options: AuthControllerOptions;
}

function makeHarness(
  overrides: Partial<AuthControllerOptions> = {},
  seed: {
    browser?: FakeBrowser;
    storage?: MemoryAuthStorage;
    keycloak?: FakeKeycloak;
  } = {},
): Harness {
  const storage = seed.storage ?? new MemoryAuthStorage();
  const keycloak = seed.keycloak ?? new FakeKeycloak();
  const browser = seed.browser ?? new FakeBrowser('/events');
  const timers = new Map<number, () => void>();
  let nextId = 1;

  const options: AuthControllerOptions = {
    env: { DEV: true },
    storage,
    location: browser.location,
    history: browser.history,
    createKeycloak: () => keycloak,
    now: () => NOW,
    initTimeoutMs: 15_000,
    discoveryTimeoutMs: 10_000,
    randomToken: () => `random-${String(nextId++)}`,
    isLocalStorageAvailable: () => true,
    dispatchPopState: () => undefined,
    setTimer: (handler) => {
      const id = nextId++;
      timers.set(id, handler);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    ...overrides,
  };

  const controller = new AuthController(options);
  return {
    controller,
    storage,
    keycloak,
    browser,
    timers,
    fireTimers: () => {
      const handlers = [...timers.values()];
      timers.clear();
      for (const handler of handlers) handler();
    },
    options,
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function discoveryResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function validDiscovery(): Response {
  return discoveryResponse({
    issuer: ISSUER,
    end_session_endpoint: ENDPOINT,
  });
}

function authenticatedHarness(
  pathnameAndSearch = '/events',
): Harness {
  const harness = makeHarness({}, { browser: new FakeBrowser(pathnameAndSearch) });
  harness.keycloak.initImpl = async () => {
    harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
    return true;
  };
  return harness;
}

const FORM_FIELD_NAMES = [
  'id_token_hint',
  'post_logout_redirect_uri',
  'state',
  'client_id',
] as const;

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

beforeEach(() => {
  // jsdom does not implement form submission; individual tests replace this
  // spy to capture the exact POST body.
  vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(
    () => undefined,
  );
});

describe('startup initialization', () => {
  it('uses the exact silent-check initialization options', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    expect(harness.keycloak.initCalls).toHaveLength(1);
    expect(harness.keycloak.initCalls[0]).toEqual({
      checkLoginIframe: false,
      silentCheckSsoFallback: false,
      pkceMethod: 'S256',
      responseMode: 'fragment',
      enableLogging: false,
      redirectUri: `${ORIGIN}/auth/callback`,
      onLoad: 'check-sso',
      silentCheckSsoRedirectUri: `${ORIGIN}/silent-check-sso.html`,
    });
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('is single-flight across repeated start calls', async () => {
    const harness = makeHarness();
    harness.controller.start();
    harness.controller.start();
    harness.controller.start();
    await flush();

    expect(harness.keycloak.initCalls).toHaveLength(1);
  });

  it('establishes an in-memory session only after init succeeds', async () => {
    const start = deferred<boolean>();
    const harness = makeHarness();
    harness.keycloak.initImpl = () => start.promise;

    harness.controller.start();
    await flush();
    expect(harness.controller.getSnapshot().status).toBe('initializing');
    expect(harness.controller.getAccessToken()).toBeNull();

    harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
    start.resolve(true);
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('authenticated');
    expect(snapshot.user).toEqual({ subject: 'reader', username: 'reader' });
    expect(harness.controller.getAccessToken()).toBe('access-reader');
  });

  it('falls back to sub when preferred_username is absent', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = async () => {
      harness.keycloak.token = 'token';
      harness.keycloak.authenticated = true;
      harness.keycloak.subject = 'subject-1';
      harness.keycloak.tokenParsed = { sub: 'subject-1' };
      return true;
    };
    harness.controller.start();
    await flush();
    expect(harness.controller.getSnapshot().user).toEqual({
      subject: 'subject-1',
      username: 'subject-1',
    });
  });

  it('runs a minimal init while the suppression flag is set', async () => {
    const storage = new MemoryAuthStorage();
    setSilentSsoSuppression(storage);
    const harness = makeHarness({}, { storage });

    harness.controller.start();
    await flush();

    expect(harness.keycloak.initCalls[0]).toEqual({
      checkLoginIframe: false,
      silentCheckSsoFallback: false,
      pkceMethod: 'S256',
      responseMode: 'fragment',
      enableLogging: false,
      redirectUri: `${ORIGIN}/auth/callback`,
    });
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(isSilentSsoSuppressed(storage)).toBe(true);
  });

  it('fails closed with storage-unavailable before any silent check', async () => {
    const harness = makeHarness();
    harness.storage.failWrites = true;

    harness.controller.start();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('storage-unavailable');
    expect(harness.keycloak.initCalls).toHaveLength(0);

    harness.controller.login();
    await flush();
    expect(harness.keycloak.loginCalls).toHaveLength(0);
    expect(harness.controller.getSnapshot().notice).toBe('storage-unavailable');
  });

  it('treats a post-logout return as suppressed when the flag cannot be read', async () => {
    const harness = makeHarness({
      bootstrap: { kind: 'post-logout', outcome: 'storage-error' },
    });
    const originalRead = harness.storage.read.bind(harness.storage);
    harness.storage.read = (key) => {
      if (key === AUTH_STORAGE_KEYS.silentSsoSuppression) {
        throw new Error('blocked');
      }
      return originalRead(key);
    };
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    expect(harness.keycloak.initCalls).toHaveLength(1);
    expect(harness.keycloak.initCalls[0]?.['onLoad']).toBeUndefined();
    expect(
      harness.keycloak.initCalls[0]?.['silentCheckSsoRedirectUri'],
    ).toBeUndefined();
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('continues startup when the pending-login read throws', async () => {
    const harness = makeHarness();
    const originalRead = harness.storage.read.bind(harness.storage);
    harness.storage.read = (key) => {
      if (key === AUTH_STORAGE_KEYS.pendingLogin) {
        throw new Error('blocked');
      }
      return originalRead(key);
    };
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    expect(harness.keycloak.initCalls).toHaveLength(1);
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('fails closed to minimal init when the suppression read throws', async () => {
    const harness = makeHarness();
    const originalRead = harness.storage.read.bind(harness.storage);
    harness.storage.read = (key) => {
      if (key === AUTH_STORAGE_KEYS.silentSsoSuppression) {
        throw new Error('blocked');
      }
      return originalRead(key);
    };
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    // An unreadable suppression flag is not permission to run a silent check.
    expect(harness.keycloak.initCalls).toHaveLength(1);
    expect(harness.keycloak.initCalls[0]?.['onLoad']).toBeUndefined();
    expect(
      harness.keycloak.initCalls[0]?.['silentCheckSsoRedirectUri'],
    ).toBeUndefined();
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');

    // Explicit sign-in still works with the minimal adapter init.
    harness.controller.login();
    await flush();
    expect(harness.keycloak.loginCalls).toHaveLength(1);
    expect(harness.keycloak.loginCalls[0]?.redirectUri).toBe(
      `${ORIGIN}/auth/callback`,
    );
  });

  it('keeps suppression across reload until a successful explicit sign-in', async () => {
    const harness = authenticatedHarness('/auth/callback#code=abc&state=oidc');
    const storage = harness.storage;
    setSilentSsoSuppression(storage);
    writeLoginTransaction(storage, { returnPath: '/events', marker: 'm' }, NOW);
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
      return true;
    };

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('authenticated');
    expect(isSilentSsoSuppressed(storage)).toBe(false);
  });

  it('reports a sanitized configuration error and never a raw message', async () => {
    const harness = makeHarness({
      createKeycloak: () => {
        throw new Error('https://sso.internal/realms/secret boom');
      },
    });

    harness.controller.start();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('error');
    expect(snapshot.error?.message).not.toContain('sso.internal');
    expect(snapshot.error?.message).not.toContain('boom');
  });

  it('notifies subscribers and stops after unsubscribe', async () => {
    const harness = makeHarness();
    const listener = vi.fn();
    const unsubscribe = harness.controller.subscribe(listener);

    harness.controller.start();
    await flush();
    expect(listener).toHaveBeenCalled();

    unsubscribe();
    const calls = listener.mock.calls.length;
    harness.controller.handlePopState();
    await flush();
    expect(listener.mock.calls.length).toBe(calls);
  });

  it('uses an injected bootstrap state instead of re-reading the location', async () => {
    const harness = makeHarness({
      location: new FakeBrowser('/auth/callback#code=x&state=y').location,
      bootstrap: { kind: 'standard' },
    });

    harness.controller.start();
    await flush();

    // Standard bootstrap means silent-check init, not callback handling.
    expect(harness.keycloak.initCalls[0]?.['onLoad']).toBe('check-sso');
  });
});

describe('init timeout and late results', () => {
  it('aborts at the app-level timeout and neutralizes a late session', async () => {
    const never = deferred<boolean>();
    const harness = makeHarness();
    harness.keycloak.initImpl = () => never.promise;

    harness.controller.start();
    await flush();
    expect(harness.controller.getSnapshot().status).toBe('initializing');

    harness.fireTimers();
    await flush();

    let snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('silent-check-timeout');

    harness.keycloak.authenticate('late-user', Math.floor(NOW / 1000) + 300);
    never.resolve(true);
    await flush();

    snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(harness.controller.getAccessToken()).toBeNull();
    expect(harness.keycloak.token).toBeUndefined();
  });

  it('never adopts a silent callback delivered after the timeout', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = () => new Promise<boolean>(() => undefined);

    harness.controller.start();
    await flush();
    harness.fireTimers();
    await flush();

    // Late token material and auth-event callbacks are neutralized.
    harness.keycloak.authenticate('late', Math.floor(NOW / 1000) + 300);
    await flush();
    harness.keycloak.onAuthRefreshSuccess?.();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(harness.controller.getAccessToken()).toBeNull();
    expect(harness.keycloak.token).toBeUndefined();
  });

  it('still allows an explicit login after a timeout', async () => {
    const hanging = new FakeKeycloak();
    hanging.initImpl = () => new Promise<boolean>(() => undefined);
    const fresh = new FakeKeycloak();
    fresh.initImpl = async () => false;
    const keycloaks = [hanging, fresh];

    const harness = makeHarness({
      createKeycloak: () => keycloaks.shift() ?? fresh,
    });
    harness.controller.start();
    await flush();
    harness.fireTimers();
    await flush();

    harness.controller.login();
    await flush();

    expect(fresh.loginCalls).toHaveLength(1);
    expect(fresh.loginCalls[0]?.redirectUri).toBe(`${ORIGIN}/auth/callback`);
  });
});

describe('explicit login and return path', () => {
  it('stores only the pathname and pins the exact redirect URI', async () => {
    const browser = new FakeBrowser(
      '/events/123?category=AUTHENTICATION&limit=100&order=occurredAt.desc',
    );
    const harness = makeHarness({}, { browser });
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();
    harness.controller.login();
    await flush();

    expect(harness.keycloak.loginCalls[0]).toEqual({
      redirectUri: `${ORIGIN}/auth/callback`,
    });
    const raw = harness.storage.read(AUTH_STORAGE_KEYS.loginTransaction);
    const record = JSON.parse(raw ?? '{}') as { v?: { returnPath?: string } };
    expect(record.v?.returnPath).toBe('/events/123');
    expect(raw ?? '').not.toContain('category');
    expect(raw ?? '').not.toContain('code_challenge');
    expect(raw ?? '').not.toContain('access');
  });

  it('rejects encoded, external and unknown return paths', async () => {
    for (const pathname of [
      '/%2f%2fevil.example',
      '/..//evil.example',
    ]) {
      const harness = makeHarness({}, { browser: new FakeBrowser(pathname) });
      harness.keycloak.initImpl = async () => false;
      harness.controller.start();
      await flush();
      harness.controller.login();
      await flush();

      const raw = harness.storage.read(AUTH_STORAGE_KEYS.loginTransaction);
      const record = JSON.parse(raw ?? '{}') as { v?: { returnPath?: string } };
      expect(record.v?.returnPath).toBe('/events');
    }
  });

  it('starts a cookie-fallback login from the root and preserves the return path', async () => {
    const storage = new MemoryAuthStorage();
    const nested = makeHarness(
      { isLocalStorageAvailable: () => false },
      { storage, browser: new FakeBrowser('/events/42') },
    );
    nested.keycloak.initImpl = async () => false;
    nested.controller.start();
    await flush();
    nested.controller.login();
    await flush();

    expect(nested.keycloak.loginCalls).toHaveLength(0);
    expect(nested.browser.assign).toHaveBeenCalledWith('/');
    expect(nested.storage.keys()).toContain(AUTH_STORAGE_KEYS.pendingLogin);

    const root = makeHarness(
      { isLocalStorageAvailable: () => false },
      { storage, browser: new FakeBrowser('/') },
    );
    root.keycloak.initImpl = async () => false;
    root.controller.start();
    await flush();

    expect(root.keycloak.loginCalls[0]?.redirectUri).toBe(
      `${ORIGIN}/auth/callback`,
    );
    const raw = storage.read(AUTH_STORAGE_KEYS.loginTransaction);
    const record = JSON.parse(raw ?? '{}') as { v?: { returnPath?: string } };
    expect(record.v?.returnPath).toBe('/events/42');
  });

  it('re-sanitizes a tampered pending return path before login', async () => {
    const storage = new MemoryAuthStorage();
    writePendingLogin(storage, '//evil.example/events', NOW);
    const harness = makeHarness(
      {},
      { storage, browser: new FakeBrowser('/') },
    );
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    expect(harness.keycloak.loginCalls).toHaveLength(1);
    const raw = storage.read(AUTH_STORAGE_KEYS.loginTransaction);
    const record = JSON.parse(raw ?? '{}') as { v?: { returnPath?: string } };
    expect(record.v?.returnPath).toBe('/events');
  });

  it('fails closed with a sanitized message when session storage is unavailable', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = async () => false;
    harness.controller.start();
    await flush();

    harness.storage.failWrites = true;
    harness.controller.login();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('storage-unavailable');
    expect(harness.keycloak.loginCalls).toHaveLength(0);
  });

  it('fails closed when the transaction write fails (storage full)', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = async () => false;
    const originalWrite = harness.storage.write.bind(harness.storage);
    harness.storage.write = (key, value) => {
      if (key === AUTH_STORAGE_KEYS.loginTransaction) {
        throw new Error('QuotaExceededError');
      }
      originalWrite(key, value);
    };

    harness.controller.start();
    await flush();
    harness.controller.login();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.error?.message).not.toContain('QuotaExceededError');
    expect(harness.keycloak.loginCalls).toHaveLength(0);
  });
});

describe('callback handling', () => {
  it('consumes the marker, removes code/state and returns to the path only', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const harness = makeHarness({}, { browser });
    writeLoginTransaction(
      harness.storage,
      { returnPath: '/events/123', marker: 'marker-1' },
      NOW,
    );
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
      return true;
    };

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('authenticated');
    expect(harness.storage.keys()).not.toContain(
      AUTH_STORAGE_KEYS.loginTransaction,
    );
    expect(harness.browser.replacements).toContain('/auth/callback');
    expect(harness.browser.replacements.at(-1)).toBe('/events/123');
    expect(harness.browser.location.href).not.toContain('code=');
    expect(harness.browser.location.href).not.toContain('state=');
    expect(harness.browser.location.pathname).toBe('/events/123');
    // Even a valid callback uses minimal init: no onLoad or silent-check URI.
    expect(harness.keycloak.initCalls[0]?.['onLoad']).toBeUndefined();
    expect(
      harness.keycloak.initCalls[0]?.['silentCheckSsoRedirectUri'],
    ).toBeUndefined();
  });

  it('never silently authenticates an invalid callback', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const harness = makeHarness({}, { browser });
    // This fake would silently authenticate if the console asked for
    // `onLoad: check-sso`; minimal init must never do so.
    harness.keycloak.initImpl = async (options) => {
      if (options?.onLoad === 'check-sso') {
        harness.keycloak.authenticate('silent-user', Math.floor(NOW / 1000) + 300);
        return true;
      }
      return false;
    };

    harness.controller.start();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('callback-rejected');
    expect(harness.controller.getAccessToken()).toBeNull();
    expect(harness.keycloak.token).toBeUndefined();
  });

  it('rejects and clears an authenticated adapter result without a transaction', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const harness = makeHarness({}, { browser });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('untrusted', Math.floor(NOW / 1000) + 300);
      return true;
    };

    harness.controller.start();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('callback-rejected');
    expect(harness.controller.getAccessToken()).toBeNull();
    expect(harness.keycloak.token).toBeUndefined();
    expect(harness.keycloak.clearTokenCalls).toBeGreaterThanOrEqual(1);
  });

  it('re-sanitizes a tampered stored return path before navigating', async () => {
    for (const tampered of [
      '//evil.example/events',
      '/\\evil.example/events',
      'https://evil.example/events',
      '/auth/callback',
      '/silent-check-sso.html',
    ]) {
      const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
      const harness = makeHarness({}, { browser });
      writeLoginTransaction(
        harness.storage,
        { returnPath: tampered, marker: 'm' },
        NOW,
      );
      harness.keycloak.initImpl = async () => {
        harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
        return true;
      };

      harness.controller.start();
      await flush();

      expect(harness.browser.location.origin).toBe(ORIGIN);
      expect(harness.browser.location.pathname).toBe('/events');
      expect(harness.browser.location.href).toBe(`${ORIGIN}/events`);
    }
  });

  it('does not navigate to an unsafe destination when replaceState throws', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const history = {
      state: { idx: 1 },
      replaceState: vi.fn(() => {
        throw new Error('replace blocked');
      }),
    };
    const harness = makeHarness({ history }, { browser });
    writeLoginTransaction(
      harness.storage,
      { returnPath: '//evil.example/events', marker: 'm' },
      NOW,
    );
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
      return true;
    };

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('authenticated');
    expect(history.replaceState).toHaveBeenCalled();
    expect(harness.browser.location.origin).toBe(ORIGIN);
    expect(harness.browser.location.href).not.toContain('evil.example');
  });

  it('rejects a callback with no app-owned marker and shows sign-in', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const harness = makeHarness({}, { browser });
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('callback-rejected');
    expect(harness.keycloak.initCalls[0]).toEqual({
      checkLoginIframe: false,
      silentCheckSsoFallback: false,
      pkceMethod: 'S256',
      responseMode: 'fragment',
      enableLogging: false,
      redirectUri: `${ORIGIN}/auth/callback`,
    });
    expect(harness.browser.location.href).not.toContain('code=');
    expect(harness.browser.location.href).not.toContain('state=');
  });

  it('rejects a replayed callback (marker already consumed)', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const storage = new MemoryAuthStorage();
    const first = makeHarness({}, { browser, storage });
    writeLoginTransaction(storage, { returnPath: '/events', marker: 'm' }, NOW);
    first.keycloak.initImpl = async () => {
      first.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
      return true;
    };
    first.controller.start();
    await flush();

    const replayBrowser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const replay = makeHarness({}, { browser: replayBrowser, storage });
    replay.keycloak.initImpl = async () => false;
    replay.controller.start();
    await flush();

    expect(replay.controller.getSnapshot().notice).toBe('callback-rejected');
    expect(replay.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('rejects an expired app-owned transaction', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const harness = makeHarness({ now: () => NOW + 11 * 60 * 1000 }, { browser });
    writeLoginTransaction(harness.storage, { returnPath: '/events', marker: 'm' }, NOW);
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().notice).toBe('callback-rejected');
  });

  it('maps an adapter state/nonce rejection to a sanitized error', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const harness = makeHarness({}, { browser });
    writeLoginTransaction(harness.storage, { returnPath: '/events', marker: 'm' }, NOW);
    harness.keycloak.initImpl = async () => {
      throw new Error('Invalid OAuth state in login callback.');
    };

    harness.controller.start();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('error');
    expect(snapshot.error?.message).not.toContain('Invalid OAuth state');
    expect(harness.browser.location.href).not.toContain('code=');
  });

  it('does not treat a marker-only callback without an authorization response as success', async () => {
    const browser = new FakeBrowser('/auth/callback');
    const harness = makeHarness({}, { browser });
    writeLoginTransaction(harness.storage, { returnPath: '/events', marker: 'm' }, NOW);
    harness.keycloak.initImpl = async (options) => {
      if (options?.onLoad === 'check-sso') {
        harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
        return true;
      }
      return false;
    };

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().notice).toBe('callback-rejected');
  });
});

describe('token refresh and session loss', () => {
  it('coalesces concurrent refreshes including a 401 during refresh', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    const refresh = deferred<boolean>();
    harness.keycloak.updateTokenImpl = () => refresh.promise;

    const first = harness.controller.handleApiUnauthorized();
    const second = harness.controller.handleApiUnauthorized();
    expect(harness.keycloak.updateTokenCalls).toEqual([-1]);

    refresh.resolve(true);
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(harness.keycloak.updateTokenCalls).toEqual([-1]);
  });

  it('returns to sign-in when refresh fails, without retrying forever', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.updateTokenImpl = async () => {
      throw new Error('refresh failed');
    };

    await expect(harness.controller.handleApiUnauthorized()).resolves.toBe(
      false,
    );
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('session-expired');
    expect(harness.keycloak.clearTokenCalls).toBeGreaterThanOrEqual(1);
    expect(harness.keycloak.loginCalls).toHaveLength(1);
  });

  it('transitions to session loss when the adapter drops authentication', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.authenticated = false;
    harness.controller.handlePopState();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('session-expired');
    expect(harness.controller.getAccessToken()).toBeNull();
    expect(harness.keycloak.loginCalls).toHaveLength(1);
  });

  it('transitions to session loss when the adapter is missing', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.authenticated = false;
    harness.keycloak.initImpl = async () => false;
    (
      harness.controller as unknown as { resetAdapter(): void }
    ).resetAdapter();
    harness.controller.handlePopState();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(harness.keycloak.loginCalls).toHaveLength(1);
  });

  it('does not refresh when unauthenticated', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = async () => false;
    harness.controller.start();
    await flush();

    await expect(harness.controller.handleApiUnauthorized()).resolves.toBe(
      false,
    );
    expect(harness.keycloak.updateTokenCalls).toEqual([]);
  });

  it('starts sign-in when a 401 persists after the retry', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.controller.handleApiAuthenticationFailure();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(harness.keycloak.loginCalls).toHaveLength(1);
  });

  it('refreshes on bfcache restore and Back/Forward navigation', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.updateTokenImpl = async () => true;

    const before = harness.controller.getSnapshot().dataEpoch;
    harness.controller.handlePageShow(false);
    expect(harness.controller.getSnapshot().dataEpoch).toBe(before);

    harness.controller.handlePageShow(true);
    await flush();
    expect(harness.controller.getSnapshot().dataEpoch).toBe(before + 1);
    expect(harness.keycloak.updateTokenCalls).toEqual([-1]);

    harness.controller.handlePopState();
    await flush();
    expect(harness.controller.getSnapshot().dataEpoch).toBe(before + 2);
    expect(harness.keycloak.updateTokenCalls).toEqual([-1, -1]);
  });

  it('does not auto-invoke sign-in after an explicit sign-out', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    setSilentSsoSuppression(harness.storage);
    harness.keycloak.updateTokenImpl = async () => {
      throw new Error('session ended');
    };
    harness.controller.handleApiAuthenticationFailure();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('signed-out');
    expect(harness.keycloak.loginCalls).toHaveLength(0);
  });

  it('fails closed to sign-in when the suppression read throws', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    const originalRead = harness.storage.read.bind(harness.storage);
    harness.storage.read = (key) => {
      if (key === AUTH_STORAGE_KEYS.silentSsoSuppression) {
        throw new Error('blocked');
      }
      return originalRead(key);
    };
    harness.keycloak.updateTokenImpl = async () => {
      throw new Error('session ended');
    };
    harness.controller.handleApiAuthenticationFailure();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });
});

describe('session and refresh (continued)', () => {
  it('detects a cross-tab sign-out on the next refresh', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.updateTokenImpl = async () => {
      throw new Error('session ended in another tab');
    };

    harness.controller.handlePopState();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('session-expired');
    expect(harness.keycloak.loginCalls).toHaveLength(1);
    // onAuthLogout is never relied on.
    expect(harness.keycloak.onAuthLogout).toBeUndefined();
  });

  it('does not revalidate on a self-suppressed replace', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc-state');
    const harness = makeHarness({}, { browser });
    writeLoginTransaction(
      harness.storage,
      { returnPath: '/events', marker: 'm' },
      NOW,
    );
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
      return true;
    };
    harness.controller.start();
    await flush();

    const epoch = harness.controller.getSnapshot().dataEpoch;
    harness.controller.handlePopState();
    expect(harness.controller.getSnapshot().dataEpoch).toBe(epoch);

    harness.keycloak.updateTokenImpl = async () => true;
    harness.controller.handlePopState();
    await flush();
    expect(harness.controller.getSnapshot().dataEpoch).toBe(epoch + 1);
  });
});

describe('development bypass', () => {
  it('needs no Keycloak and never issues a token', () => {
    const harness = makeHarness({ forceDevelopmentBypass: true });
    harness.controller.start();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('authenticated');
    expect(snapshot.isDevelopmentBypass).toBe(true);
    expect(harness.controller.getAccessToken()).toBeNull();
    expect(harness.keycloak.initCalls).toHaveLength(0);
  });

  it('does not auto-invoke sign-in on API 401 in bypass mode', async () => {
    const harness = makeHarness({ forceDevelopmentBypass: true });
    harness.controller.start();

    await expect(harness.controller.handleApiUnauthorized()).resolves.toBe(
      false,
    );
    harness.controller.handleApiAuthenticationFailure();
    expect(harness.keycloak.loginCalls).toHaveLength(0);
  });

  it('cannot force the bypass from a production build', () => {
    const harness = makeHarness({
      env: {
        DEV: true,
        VITE_BUILD_TARGET: 'production',
        VITE_AUTH_DISABLED: 'true',
      },
      forceDevelopmentBypass: true,
    });
    expect(harness.controller.getSnapshot().isDevelopmentBypass).toBe(false);
    expect(harness.controller.getSnapshot().status).toBe('initializing');
  });

  it('signs out locally inside the bypass', async () => {
    const harness = makeHarness({ forceDevelopmentBypass: true });
    harness.controller.start();
    await harness.controller.logout();
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(harness.keycloak.initCalls).toHaveLength(0);
  });
});

describe('logout', () => {
  function captureSubmit() {
    const captured: {
      method: string;
      action: string;
      fields: Record<string, string>;
    }[] = [];
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(
      function (this: HTMLFormElement) {
        const formData = new FormData(this);
        const fields: Record<string, string> = {};
        for (const [name, value] of formData.entries()) {
          fields[name] = String(value);
        }
        captured.push({ method: this.method, action: this.action, fields });
      },
    );
    return captured;
  }

  it('sets suppression first, clears local state and submits exact form fields', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(validDiscovery());
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();

    const captured = captureSubmit();
    const epoch = controller.getSnapshot().dataEpoch;

    await controller.logout();
    await flush();

    expect(harness.storage.read(AUTH_STORAGE_KEYS.silentSsoSuppression)).toBe(
      '1',
    );
    expect(captured).toHaveLength(1);
    const submitted = captured[0];
    expect(submitted?.method).toBe('post');
    expect(submitted?.action).toBe(ENDPOINT);
    expect(Object.keys(submitted?.fields ?? {}).sort()).toEqual(
      [...FORM_FIELD_NAMES].sort(),
    );
    expect(submitted?.fields['id_token_hint']).toBe('id-auditor');
    expect(submitted?.fields['post_logout_redirect_uri']).toBe(`${ORIGIN}/`);
    expect(submitted?.fields['client_id']).toBe('audit-console');
    const state = submitted?.fields['state'] ?? '';
    expect(state.length).toBeGreaterThan(0);
    expect(consumeLogoutState(harness.storage, state, NOW)).toBe(true);

    expect(controller.getSnapshot().status).toBe('unauthenticated');
    expect(controller.getSnapshot().dataEpoch).toBe(epoch + 1);
    expect(harness.keycloak.idToken).toBeUndefined();
    expect(harness.browser.replacements).toEqual([]);
    expect(harness.browser.location.href).not.toContain('id_token');
    expect(harness.browser.location.href).not.toContain(state);
    // No token material is persisted anywhere.
    for (const value of harness.storage.values.values()) {
      expect(value).not.toContain('access-auditor');
      expect(value).not.toContain('id-auditor');
    }
  });

  it('does not call the end-session endpoint without an ID token', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(validDiscovery());
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();
    // Simulate an already-cleared ID token after the access token was lost.
    harness.keycloak.idToken = undefined;

    const captured = captureSubmit();
    await controller.logout();

    expect(captured).toHaveLength(0);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(isSilentSsoSuppressed(harness.storage)).toBe(true);
    expect(controller.getSnapshot().status).toBe('unauthenticated');
    expect(controller.getSnapshot().notice).toBe('signed-out');
  });

  it('clears local state and shows a sanitized failure when discovery fails', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(
      discoveryResponse({ issuer: ISSUER }, 500),
    );
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();

    const captured = captureSubmit();
    await controller.logout();

    const snapshot = controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.error?.kind).toBe('logout');
    expect(snapshot.error?.message).not.toContain('127.0.0.1');
    expect(isSilentSsoSuppressed(harness.storage)).toBe(true);
    expect(captured).toHaveLength(0);
  });

  it('rejects a discovery issuer mismatch before submitting', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(
      discoveryResponse({
        issuer: 'http://127.0.0.1:8180/realms/other',
        end_session_endpoint: ENDPOINT,
      }),
    );
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();

    const captured = captureSubmit();
    await controller.logout();

    expect(captured).toHaveLength(0);
    expect(controller.getSnapshot().error?.kind).toBe('logout');
  });

  it('fails closed when the suppression marker cannot be written', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    const fetchFn = vi.fn();
    harness.storage.failWrites = true;
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    // The new controller starts from the same (still authenticated) storage.
    controller.start();
    await flush();
    harness.storage.failWrites = true;

    const captured = captureSubmit();
    await controller.logout();

    expect(captured).toHaveLength(0);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(controller.getSnapshot().notice).toBe('storage-unavailable');
  });

  it('fails closed when the one-time logout state cannot be stored', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(validDiscovery());
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();

    const originalWrite = harness.storage.write.bind(harness.storage);
    harness.storage.write = (key, value) => {
      if (key === AUTH_STORAGE_KEYS.logoutState) throw new Error('full');
      originalWrite(key, value);
    };

    const captured = captureSubmit();
    await controller.logout();

    expect(captured).toHaveLength(0);
    expect(controller.getSnapshot().status).toBe('unauthenticated');
    expect(controller.getSnapshot().notice).toBe('storage-unavailable');
  });

  it('keeps the suppression marker across the post-logout return', async () => {
    const storage = new MemoryAuthStorage();
    setSilentSsoSuppression(storage);
    writeLogoutState(storage, 'logout-state', NOW);
    const browser = new FakeBrowser('/?state=logout-state');
    const harness = makeHarness({}, { storage, browser });
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    const snapshot = harness.controller.getSnapshot();
    expect(snapshot.status).toBe('unauthenticated');
    expect(snapshot.notice).toBe('signed-out');
    expect(browser.location.href).toBe(`${ORIGIN}/`);
    expect(isSilentSsoSuppressed(storage)).toBe(true);
    // Minimal init: no silent check after logout.
    expect(harness.keycloak.initCalls[0]?.['onLoad']).toBeUndefined();
  });

  it('keeps suppression and shows sign-in for a mismatched post-logout state', async () => {
    const storage = new MemoryAuthStorage();
    setSilentSsoSuppression(storage);
    writeLogoutState(storage, 'expected', NOW);
    const browser = new FakeBrowser('/?state=replayed');
    const harness = makeHarness({}, { storage, browser });
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().notice).toBe(
      'logout-state-rejected',
    );
    expect(isSilentSsoSuppressed(storage)).toBe(true);
    expect(browser.location.href).toBe(`${ORIGIN}/`);
  });
});

describe('privacy of logs and storage', () => {
  it('never logs or writes transaction data to console output', async () => {
    const consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc');
    const harness = makeHarness({}, { browser });
    writeLoginTransaction(harness.storage, { returnPath: '/events', marker: 'm' }, NOW);
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('reader', Math.floor(NOW / 1000) + 300);
      return true;
    };
    harness.controller.start();
    await flush();
    await harness.controller.logout();

    expect(consoleInfo).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });
});

describe('production default dependencies', () => {
  it('uses the browser location/history, random token, localStorage probe and form defaults', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => {
      keycloak.authenticate('defaults', Math.floor(Date.now() / 1000) + 300);
      return true;
    };
    const fetchFn = vi.fn().mockResolvedValue(validDiscovery());
    vi.stubGlobal('fetch', fetchFn);
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    const submit = vi
      .spyOn(HTMLFormElement.prototype, 'submit')
      .mockImplementation(() => undefined);
    const storage = new MemoryAuthStorage();
    writeLoginTransaction(storage, { returnPath: '/events', marker: 'm' }, Date.now());
    window.history.replaceState(null, '', '/auth/callback#code=abc&state=oidc');

    const controller = new AuthController({
      env: { DEV: true },
      storage,
      createKeycloak: () => keycloak,
      initTimeoutMs: 100,
    });
    controller.start();
    await flush();

    expect(controller.getSnapshot().status).toBe('authenticated');
    expect(dispatch).toHaveBeenCalled();
    expect(window.location.pathname).toBe('/events');

    await controller.logout();
    expect(fetchFn).toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('builds a real Keycloak instance when no factory is injected', () => {
    const controller = new AuthController({
      env: { DEV: true },
      storage: new MemoryAuthStorage(),
      bootstrap: { kind: 'standard' },
      setTimer: () => 1,
      clearTimer: () => undefined,
    });
    const instance = (
      controller as unknown as { createKeycloakInstance(): unknown }
    ).createKeycloakInstance();
    expect(instance).toBeInstanceOf(Keycloak);
  });

  it('defaults the init timeout to a real timer and aborts', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = () => new Promise<boolean>(() => undefined);
    window.history.replaceState(null, '', '/events');
    const controller = new AuthController({
      env: { DEV: true },
      storage: new MemoryAuthStorage(),
      createKeycloak: () => keycloak,
      initTimeoutMs: 5,
    });
    controller.start();
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(controller.getSnapshot().notice).toBe('silent-check-timeout');
  });

  it('detects an unavailable localStorage for the cookie fallback', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => false;
    window.history.replaceState(null, '', '/');
    const controller = new AuthController({
      env: { DEV: true },
      storage: new MemoryAuthStorage(),
      createKeycloak: () => keycloak,
      setTimer: () => 1,
      clearTimer: () => undefined,
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    controller.start();
    await flush();
    controller.login();
    await flush();

    // At the root there is no nested-route restart; explicit login proceeds.
    expect(keycloak.loginCalls).toHaveLength(1);
  });
});

describe('defensive startup branches', () => {
  it('continues when session storage reads throw at startup', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = async () => false;
    harness.storage.failReads = true;

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('rejects a callback when the transaction read throws', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc');
    const harness = makeHarness({}, { browser });
    harness.keycloak.initImpl = async () => false;
    harness.storage.failReads = true;

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().notice).toBe('callback-rejected');
  });

  it('shows callback-failed when a valid callback yields no session', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc');
    const harness = makeHarness({}, { browser });
    writeLoginTransaction(harness.storage, { returnPath: '/events', marker: 'm' }, NOW);
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().notice).toBe('callback-failed');
  });

  it('times out a callback with the callback notice', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc');
    const harness = makeHarness({}, { browser });
    writeLoginTransaction(harness.storage, { returnPath: '/events', marker: 'm' }, NOW);
    harness.keycloak.initImpl = () => new Promise<boolean>(() => undefined);

    harness.controller.start();
    await flush();
    harness.fireTimers();
    await flush();

    expect(harness.controller.getSnapshot().notice).toBe('callback-failed');
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('rejects a callback whose address is not a parseable URL', async () => {
    const storage = new MemoryAuthStorage();
    const location = {
      origin: ORIGIN,
      pathname: '/auth/callback',
      search: '',
      href: 'not a url',
      assign: vi.fn(),
    };
    const history = {
      state: null,
      replaceState: vi.fn(),
    };
    const harness = makeHarness(
      { location, history },
      { storage },
    );
    harness.keycloak.initImpl = async () => false;
    writeLoginTransaction(storage, { returnPath: '/events', marker: 'm' }, NOW);

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().notice).toBe('callback-rejected');
  });

  it('ignores the timeout handler after a settled init when not cleared', async () => {
    const timers: (() => void)[] = [];
    const harness = makeHarness({
      setTimer: (handler) => {
        timers.push(handler);
        return timers.length;
      },
      clearTimer: () => undefined,
    });
    harness.keycloak.initImpl = async () => false;

    harness.controller.start();
    await flush();
    for (const timer of timers) timer();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });
});

describe('adapter hooks and claim fallbacks', () => {
  it('refreshes on token expiry and schedules on refresh success', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.updateTokenImpl = async () => true;
    harness.keycloak.onAuthRefreshSuccess?.();
    harness.fireTimers();
    await flush();
    expect(harness.keycloak.updateTokenCalls).toEqual([-1]);

    harness.keycloak.onTokenExpired?.();
    await flush();
    expect(harness.keycloak.updateTokenCalls).toEqual([-1, -1]);
  });

  it('treats an adapter refresh error as session loss', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.onAuthRefreshError?.();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(harness.keycloak.loginCalls).toHaveLength(1);
  });

  it('does not schedule a refresh when signed out or without expiry', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();
    await harness.controller.logout();
    const timerCount = harness.timers.size;

    harness.keycloak.onAuthRefreshSuccess?.();
    expect(harness.timers.size).toBe(timerCount);

    const noExpiry = makeHarness();
    noExpiry.keycloak.initImpl = async () => {
      noExpiry.keycloak.token = 'token';
      noExpiry.keycloak.authenticated = true;
      noExpiry.keycloak.tokenParsed = { preferred_username: 'no-exp' };
      return true;
    };
    noExpiry.controller.start();
    await flush();
    expect(noExpiry.timers.size).toBe(0);
  });

  it('falls back from subject to sub and then to a neutral username', async () => {
    const subOnly = makeHarness();
    subOnly.keycloak.initImpl = async () => {
      subOnly.keycloak.token = 'token';
      subOnly.keycloak.authenticated = true;
      subOnly.keycloak.tokenParsed = { sub: 'subject-only', exp: 10 };
      return true;
    };
    subOnly.controller.start();
    await flush();
    expect(subOnly.controller.getSnapshot().user?.username).toBe('subject-only');

    const unknown = makeHarness();
    unknown.keycloak.initImpl = async () => {
      unknown.keycloak.token = 'token';
      unknown.keycloak.authenticated = true;
      unknown.keycloak.tokenParsed = {};
      return true;
    };
    unknown.controller.start();
    await flush();
    expect(unknown.controller.getSnapshot().user?.username).toBe('unknown');
    expect(unknown.controller.getSnapshot().user?.subject).toBe('');
  });

  it('returns null when the token is unavailable on an authenticated session', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();
    delete harness.keycloak.token;
    expect(harness.controller.getAccessToken()).toBeNull();
  });

  it('revalidates on popstate for bypass and terminal states', async () => {
    const bypass = makeHarness({ forceDevelopmentBypass: true });
    bypass.controller.start();
    bypass.controller.handlePopState();
    expect(bypass.controller.getSnapshot().dataEpoch).toBe(1);

    const terminal = makeHarness();
    terminal.keycloak.initImpl = () => new Promise<boolean>(() => undefined);
    terminal.controller.start();
    await flush();
    terminal.fireTimers();
    await flush();
    terminal.controller.handlePopState();
    expect(terminal.controller.getSnapshot().notice).toBe(
      'silent-check-timeout',
    );
  });
});

describe('logout defensive branches', () => {
  it('fails closed with a configuration error before discovery', async () => {
    const keycloak = new FakeKeycloak();
    keycloak.initImpl = async () => {
      keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    const storage = new MemoryAuthStorage();
    const controller = new AuthController({
      env: {
        DEV: true,
        VITE_BUILD_TARGET: 'production',
        VITE_KEYCLOAK_URL: 'https://sso.audit.internal',
        VITE_KEYCLOAK_REALM: 'audit-dev',
        VITE_KEYCLOAK_CLIENT_ID: 'audit-console',
      },
      storage,
      createKeycloak: () => keycloak,
      bootstrap: { kind: 'standard' },
      randomToken: () => 'state',
      setTimer: () => 1,
      clearTimer: () => undefined,
      dispatchPopState: () => undefined,
      fetchFn: vi.fn() as unknown as typeof fetch,
    });
    controller.start();
    await flush();

    await controller.logout();

    expect(controller.getSnapshot().error?.kind).toBe('configuration');
    expect(controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('tolerates a storage-remove failure while clearing the failed logout state', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(validDiscovery());
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();

    harness.storage.failRemoves = true;
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {
      throw new Error('submit blocked');
    });
    await controller.logout();

    expect(controller.getSnapshot().error?.kind).toBe('logout');
  });

  it('reports a sanitized failure when form submission throws', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(validDiscovery());
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();

    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {
      throw new Error('submit blocked');
    });
    await controller.logout();

    expect(controller.getSnapshot().error?.kind).toBe('logout');
    expect(controller.getSnapshot().error?.message).not.toContain(
      'submit blocked',
    );
    // The failed submit must not leave the hidden form or ID token behind, and
    // the one-time logout state record is cleared rather than left pending.
    expect(document.querySelector('[data-audit-console-logout]')).toBeNull();
    expect(document.querySelector('input[name="id_token_hint"]')).toBeNull();
    expect(harness.storage.keys()).not.toContain(AUTH_STORAGE_KEYS.logoutState);
    expect(harness.storage.read(AUTH_STORAGE_KEYS.silentSsoSuppression)).toBe(
      '1',
    );
  });
});

describe('login defensive branches', () => {
  it('lets login() select the bypass path', () => {
    const harness = makeHarness({ forceDevelopmentBypass: true });
    harness.controller.start();
    harness.controller.login();
    expect(harness.controller.getSnapshot().status).toBe('authenticated');
    expect(harness.keycloak.loginCalls).toHaveLength(0);
  });

  it('guards against concurrent explicit login calls', async () => {
    const login = deferred<void>();
    const harness = makeHarness();
    harness.keycloak.initImpl = async () => false;
    harness.keycloak.loginImpl = () => login.promise;
    harness.controller.start();
    await flush();

    harness.controller.login();
    harness.controller.login();
    await flush();
    expect(harness.keycloak.loginCalls).toHaveLength(1);
    login.resolve();
  });

  it('recreates the adapter after a failed initialization before login', async () => {
    const failing = new FakeKeycloak();
    failing.initImpl = async () => {
      throw new Error('init failed');
    };
    const usable = new FakeKeycloak();
    usable.initImpl = async () => false;
    const queue = [failing, usable];

    const harness = makeHarness({
      createKeycloak: () => queue.shift() ?? usable,
    });
    harness.controller.start();
    await flush();
    expect(harness.controller.getSnapshot().status).toBe('error');

    harness.controller.login();
    await flush();

    expect(usable.loginCalls).toHaveLength(1);
  });

  it('fails closed when recreating the adapter throws', async () => {
    const hanging = new FakeKeycloak();
    hanging.initImpl = () => new Promise<boolean>(() => undefined);
    let calls = 0;
    const harness = makeHarness({
      createKeycloak: () => {
        calls += 1;
        if (calls === 1) return hanging;
        throw new Error('cannot create adapter');
      },
    });
    harness.controller.start();
    await flush();
    harness.fireTimers();
    await flush();

    harness.controller.login();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('error');
    expect(harness.controller.getSnapshot().error?.message).not.toContain(
      'cannot create adapter',
    );
  });

  it('returns null when the recreated adapter initialization fails', async () => {
    const failing = new FakeKeycloak();
    failing.initImpl = async () => {
      throw new Error('init failed');
    };
    const stillFailing = new FakeKeycloak();
    stillFailing.initImpl = async () => {
      throw new Error('init failed again');
    };
    const queue = [failing, stillFailing];

    const harness = makeHarness({
      createKeycloak: () => queue.shift() ?? stillFailing,
    });
    harness.controller.start();
    await flush();
    harness.controller.login();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('error');
  });
});

describe('adapter neutralization and discarded-session branches', () => {
  it('neutralizes every late adapter event after the init timeout', async () => {
    const harness = makeHarness();
    harness.keycloak.initImpl = () => new Promise<boolean>(() => undefined);
    harness.controller.start();
    await flush();
    harness.keycloak.clearToken = () => {
      harness.keycloak.clearTokenCalls += 1;
      return Promise.reject(new Error('clear failed'));
    };
    harness.fireTimers();
    await flush();

    const before = harness.keycloak.clearTokenCalls;
    harness.keycloak.onAuthSuccess?.();
    harness.keycloak.onAuthRefreshSuccess?.();
    harness.keycloak.onAuthError?.();
    harness.keycloak.onAuthRefreshError?.();
    harness.keycloak.onTokenExpired?.();
    harness.keycloak.onAuthLogout?.();
    await flush();

    expect(harness.keycloak.clearTokenCalls).toBeGreaterThan(before);
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('keeps a single refresh in flight for repeated adapter expiry events', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    const refresh = deferred<boolean>();
    harness.keycloak.updateTokenImpl = () => refresh.promise;
    harness.keycloak.onTokenExpired?.();
    harness.keycloak.onTokenExpired?.();
    expect(harness.keycloak.updateTokenCalls).toEqual([-1]);
    refresh.resolve(true);
    await flush();
  });

  it('ignores duplicate session-loss events while sign-in is starting', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    const login = deferred<void>();
    harness.keycloak.loginImpl = () => login.promise;

    harness.keycloak.onAuthRefreshError?.();
    harness.keycloak.onAuthRefreshError?.();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(harness.keycloak.loginCalls).toHaveLength(1);
    login.resolve();
  });

  it('tolerates a 401 after the adapter has been discarded', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    (
      harness.controller as unknown as { resetAdapter(): void }
    ).resetAdapter();
    harness.keycloak.initImpl = async () => false;
    await expect(harness.controller.handleApiUnauthorized()).resolves.toBe(
      false,
    );
    harness.controller.handleApiAuthenticationFailure();
    await flush();
    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('clears local state when logout runs without an adapter', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    (
      harness.controller as unknown as { resetAdapter(): void }
    ).resetAdapter();
    await harness.controller.logout();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
    expect(isSilentSsoSuppressed(harness.storage)).toBe(true);
  });

  it('rejects a callback timeline whose minimal init fails', async () => {
    const browser = new FakeBrowser('/auth/callback#code=abc&state=oidc');
    const harness = makeHarness({}, { browser });
    harness.keycloak.initImpl = async () => {
      throw new ConsoleConfigurationError('sanitized configuration failure');
    };

    harness.controller.start();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('error');
    expect(harness.controller.getSnapshot().error?.message).toBe(
      'sanitized configuration failure',
    );
  });
});

describe('adapter token-clearing failures', () => {
  it('does not throw when session-loss token clearing fails', async () => {
    const harness = authenticatedHarness();
    harness.controller.start();
    await flush();

    harness.keycloak.clearToken = () => {
      harness.keycloak.clearTokenCalls += 1;
      return Promise.reject(new Error('clear failed'));
    };
    harness.keycloak.onAuthRefreshError?.();
    await flush();

    expect(harness.controller.getSnapshot().status).toBe('unauthenticated');
  });

  it('does not throw when logout token clearing fails', async () => {
    const harness = authenticatedHarness();
    const fetchFn = vi.fn().mockResolvedValue(validDiscovery());
    const controller = new AuthController({
      ...harness.options,
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    harness.keycloak.initImpl = async () => {
      harness.keycloak.authenticate('auditor', Math.floor(NOW / 1000) + 300);
      return true;
    };
    controller.start();
    await flush();

    harness.keycloak.clearToken = () => {
      harness.keycloak.clearTokenCalls += 1;
      return Promise.reject(new Error('clear failed'));
    };
    await controller.logout();

    expect(controller.getSnapshot().status).toBe('unauthenticated');
  });
});
