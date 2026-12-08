import { expect, test, type Page } from '@playwright/test';
import {
  CONSOLE_ORIGIN,
  CONSOLE_POST_LOGOUT_URI,
  CONSOLE_REDIRECT_URI,
  CONSOLE_SILENT_CHECK_URI,
  CONSOLE_URL,
  KEYCLOAK_DISCOVERY_URL,
  KEYCLOAK_ISSUER,
  KEYCLOAK_LOGOUT_URL,
  KEYCLOAK_ORIGIN,
} from './support/endpoints.ts';

/**
 * Real-browser authentication E2E (M4 tasks 2.1, 2.7, 3.11, 3.13).
 *
 * Uses the synthetic development Keycloak users from the checked-in
 * `audit-dev` realm (`audit-reader` / `audit-no-role`). Runner credentials may
 * be overridden with untracked `E2E_AUDIT_READER_*` / `E2E_AUDIT_NO_ROLE_*`
 * environment variables; the fallbacks are documented development fixtures,
 * never production credentials. These values are not in console source,
 * `VITE_*` inputs or the browser bundle.
 */

const READER = {
  username: process.env.E2E_AUDIT_READER_USERNAME ?? 'audit-reader',
  password: process.env.E2E_AUDIT_READER_PASSWORD ?? 'audit-reader-dev-password',
} as const;

const NO_ROLE = {
  username: process.env.E2E_AUDIT_NO_ROLE_USERNAME ?? 'audit-no-role',
  password:
    process.env.E2E_AUDIT_NO_ROLE_PASSWORD ?? 'audit-no-role-dev-password',
} as const;

interface JwtPayload {
  iss?: string;
  aud?: string | string[];
  azp?: string;
  typ?: string;
  preferred_username?: string;
  sub?: string;
  scope?: string;
  realm_access?: { roles?: string[] };
}

function decodeJwtPayload(token: string): JwtPayload {
  const segment = token.split('.')[1];
  if (segment === undefined) throw new Error('The access token is not a JWT.');
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as JwtPayload;
}

async function openSignIn(page: Page, path = '/events'): Promise<void> {
  await page.goto(`${CONSOLE_ORIGIN}${path}`);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({
    timeout: 20_000,
  });
}

async function completeKeycloakLogin(
  page: Page,
  credentials: { username: string; password: string },
): Promise<void> {
  await page.locator('#username').fill(credentials.username);
  await page.locator('#password').fill(credentials.password);
  await page.locator('#kc-login').click();
  await page.waitForFunction(
    (origin) =>
      window.location.origin === origin &&
      !window.location.pathname.startsWith('/auth/callback'),
    CONSOLE_ORIGIN,
    { timeout: 20_000 },
  );
}

async function clickSignInAndAuthenticate(
  page: Page,
  credentials: { username: string; password: string },
): Promise<void> {
  await page.getByRole('button', { name: 'Sign in with Keycloak' }).click();
  await page.waitForURL(/\/realms\/audit-dev\/protocol\/openid-connect\/auth/, {
    timeout: 15_000,
  });
  await completeKeycloakLogin(page, credentials);
}

/**
 * Sign in a second tab while the first tab's SSO session is alive. Keycloak
 * keeps a single browser-wide auth-session cookie, so two simultaneous login
 * form submissions in one browser context invalidate each other; this helper
 * completes the second tab's own OIDC flow (possibly without a form because
 * the SSO session already exists) against the shared adapter storage.
 */
async function signInFromExistingSso(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign in with Keycloak' }).click();
  const outcome = await Promise.race([
    page
      .locator('#username')
      .waitFor({ timeout: 20_000 })
      .then(() => 'form' as const),
    page
      .getByRole('heading', { name: 'Audit Events' })
      .waitFor({ timeout: 20_000 })
      .then(() => 'sso' as const),
  ]);
  if (outcome === 'form') {
    await completeKeycloakLogin(page, READER);
  }
}

async function expectCallbackParametersRemoved(page: Page): Promise<void> {
  const url = new URL(page.url());
  expect(url.searchParams.has('code')).toBe(false);
  expect(url.searchParams.has('state')).toBe(false);
  expect(url.hash).toBe('');
}

/** Read every browser storage value for token/leak assertions. */
async function readBrowserStorage(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const values: string[] = [];
    for (const storage of [window.localStorage, window.sessionStorage]) {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key === null) continue;
        values.push(`${key}=${storage.getItem(key) ?? ''}`);
      }
    }
    return values;
  });
}

test.describe('console authentication (real Keycloak)', () => {
  test('issues a console token with the required claims, discovery CORS and form-POST logout state echo', async ({
    page,
  }) => {
    const consoleRequests: string[] = [];
    page.on('request', (request) => {
      const authorization = request.headers()['authorization'];
      if (
        request.url().startsWith(`${CONSOLE_ORIGIN}/v1/events`) &&
        authorization !== undefined
      ) {
        consoleRequests.push(authorization);
      }
    });

    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible({
      timeout: 15_000,
    });
    await expect.poll(() => consoleRequests.length).toBeGreaterThan(0);

    const authorization = consoleRequests.at(-1) ?? '';
    expect(authorization.startsWith('Bearer ')).toBe(true);
    const claims = decodeJwtPayload(authorization.slice('Bearer '.length));
    expect(claims.iss).toBe(KEYCLOAK_ISSUER);
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    expect(audience).toContain('audit-service');
    expect(claims.typ).toBe('Bearer');
    expect(claims.realm_access?.roles ?? []).toContain('audit.read');
    // Documented development fixture: preferred_username is present; the
    // token subject is the documented fallback.
    expect(claims.preferred_username ?? claims.sub).toBe(READER.username);

    // Discovery is CORS-readable from the exact console origin.
    const discoveryStatus = await page.evaluate(async (url) => {
      const response = await fetch(url, { credentials: 'omit' });
      return response.status;
    }, KEYCLOAK_DISCOVERY_URL);
    expect(discoveryStatus).toBe(200);

    // Capture the top-level form POST and Keycloak's exact state echo.
    let postedState: string | null = null;
    let logoutLocation: string | null = null;
    page.on('request', (request) => {
      if (request.method() !== 'POST' || request.url() !== KEYCLOAK_LOGOUT_URL) {
        return;
      }
      const body = new URLSearchParams(request.postData() ?? '');
      postedState = body.get('state');
      expect(body.get('client_id')).toBe('audit-console');
      expect(body.get('post_logout_redirect_uri')).toBe(
        CONSOLE_POST_LOGOUT_URI,
      );
      expect(body.get('id_token_hint') ?? '').not.toBe('');
    });
    page.on('response', (response) => {
      if (
        response.request().method() === 'POST' &&
        response.url() === KEYCLOAK_LOGOUT_URL
      ) {
        logoutLocation = response.headers()['location'] ?? null;
      }
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(CONSOLE_POST_LOGOUT_URI);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

    expect(postedState).not.toBeNull();
    expect(logoutLocation).not.toBeNull();
    const echoed = new URL(logoutLocation as unknown as string);
    expect(echoed.origin + echoed.pathname).toBe(CONSOLE_POST_LOGOUT_URI);
    expect(echoed.searchParams.get('state')).toBe(postedState);
    expect(new URL(page.url()).searchParams.has('state')).toBe(false);
    expect(page.url()).toBe(CONSOLE_POST_LOGOUT_URI);
    expect(page.url()).not.toContain('id_token');
  });

  test('signs in, removes callback code/state and keeps tokens out of storage and URLs', async ({
    page,
  }) => {
    await openSignIn(page);
    const apiResponse = page.waitForResponse(
      (response) =>
        response.url().startsWith(`${CONSOLE_ORIGIN}/v1/events`) &&
        response.request().method() === 'GET',
      { timeout: 20_000 },
    );
    await clickSignInAndAuthenticate(page, READER);

    const response = await apiResponse;
    expect(response.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();
    await expectCallbackParametersRemoved(page);
    expect(page.url()).toBe(`${CONSOLE_ORIGIN}/events`);

    const storage = await readBrowserStorage(page);
    for (const entry of storage) {
      expect(entry).not.toMatch(/eyJ[A-Za-z0-9_-]+\.eyJ/);
      expect(entry).not.toContain('access_token');
      expect(entry).not.toContain('refresh_token');
      expect(entry).not.toContain('id_token');
    }
    expect(storage.some((entry) => entry.startsWith('kc-callback-'))).toBe(
      false,
    );
  });

  test('presents authorization-denied for the synthetic no-role user and does not sign out', async ({
    page,
  }) => {
    await openSignIn(page);
    const forbidden = page.waitForResponse(
      (response) =>
        response.url().startsWith(`${CONSOLE_ORIGIN}/v1/events`) &&
        response.status() === 403,
      { timeout: 20_000 },
    );
    await clickSignInAndAuthenticate(page, NO_ROLE);

    await forbidden;
    await expect(
      page.getByRole('heading', { name: 'Access denied' }),
    ).toBeVisible();
    expect(page.url()).toBe(`${CONSOLE_ORIGIN}/events`);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toHaveCount(0);
    // Still authenticated (no sign-out loop): the shell renders.
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Sign out' }),
    ).toBeVisible();
  });

  test('restores only the pre-sign-in pathname, never filter or cursor query state', async ({
    page,
  }) => {
    const eventId = '00000000-0000-4000-8000-000000000000';
    await openSignIn(
      page,
      `/events/${eventId}?category=AUTHENTICATION&limit=100&order=occurredAt.asc`,
    );
    await clickSignInAndAuthenticate(page, READER);

    await page.waitForURL(`${CONSOLE_ORIGIN}/events/${eventId}`);
    const url = new URL(page.url());
    expect(url.pathname).toBe(`/events/${eventId}`);
    expect(url.search).toBe('');
    await expectCallbackParametersRemoved(page);
  });

  test('logout returns to the exact root and suppresses silent SSO across reloads', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(CONSOLE_POST_LOGOUT_URI);
    expect(page.url()).toBe(CONSOLE_POST_LOGOUT_URI);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('signed out');

    let silentCheckRequests = 0;
    page.on('request', (request) => {
      if (request.url().startsWith(CONSOLE_SILENT_CHECK_URI)) {
        silentCheckRequests += 1;
      }
    });

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.waitForTimeout(2_000);
    expect(silentCheckRequests).toBe(0);
    expect(page.url()).toBe(CONSOLE_POST_LOGOUT_URI);
  });

  test('explicit sign-in still works after logout suppression', async ({ page }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(CONSOLE_POST_LOGOUT_URI);

    await clickSignInAndAuthenticate(page, READER);
    await page.waitForURL(`${CONSOLE_ORIGIN}/events`);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();
    const suppression = await page.evaluate(() =>
      window.sessionStorage.getItem('audit-console.auth.silent-sso-suppressed'),
    );
    expect(suppression).toBeNull();
  });

  test('rejects a missing or tampered post-logout state and strips it from the URL', async ({
    page,
  }) => {
    await page.goto(`${CONSOLE_ORIGIN}/?state=tampered-state`);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(page.url()).toBe(CONSOLE_POST_LOGOUT_URI);

    await page.goto(`${CONSOLE_ORIGIN}/?state=`);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(page.url()).toBe(CONSOLE_POST_LOGOUT_URI);
  });

  test('forces sign-in for a tampered post-logout state while the SSO session is alive', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    let silentRequests = 0;
    page.on('request', (request) => {
      const url = request.url();
      if (url.startsWith(CONSOLE_SILENT_CHECK_URI)) {
        silentRequests += 1;
        return;
      }
      if (url.includes('/protocol/openid-connect/auth')) {
        const parsed = new URL(url);
        if (parsed.searchParams.get('prompt') === 'none') silentRequests += 1;
      }
    });

    // The Keycloak SSO session from the successful login is still alive, but a
    // rejected post-logout return must never silently re-authenticate.
    await page.goto(`${CONSOLE_ORIGIN}/?state=tampered`);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({
      timeout: 20_000,
    });
    expect(page.url()).toBe(CONSOLE_POST_LOGOUT_URI);
    expect(
      await page.evaluate(() =>
        window.sessionStorage.getItem('audit-console.auth.silent-sso-suppressed'),
      ),
    ).toBe('1');
    await page.waitForTimeout(2_000);
    expect(silentRequests).toBe(0);
  });

  test('blocks silent SSO, shows sign-in after the bounded timeout and still permits explicit login', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.route('**/protocol/openid-connect/auth**', async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('prompt') === 'none') {
        await route.abort();
        return;
      }
      await route.continue();
    });

    await page.goto(`${CONSOLE_ORIGIN}/events`);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({
      timeout: 25_000,
    });
    await expect(page.getByRole('status')).toContainText(
      'did not answer the background sign-in check',
    );

    await clickSignInAndAuthenticate(page, READER);
    await page.waitForURL(`${CONSOLE_ORIGIN}/events`);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();
  });

  test('retries once after a controlled 401 with a refreshed token', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    let eventRequests = 0;
    await page.route('**/v1/events**', async (route) => {
      eventRequests += 1;
      if (eventRequests === 1) {
        await route.fulfill({
          status: 401,
          contentType: 'application/problem+json',
          body: JSON.stringify({
            type: 'about:blank',
            title: 'Unauthorized',
            status: 401,
            detail: 'Expired session',
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible({
      timeout: 20_000,
    });
    await expect.poll(() => eventRequests).toBeGreaterThanOrEqual(2);
    expect(page.url()).toBe(`${CONSOLE_ORIGIN}/events`);
    await page.unroute('**/v1/events**');
  });

  test('signs in when a controlled 401 persists after the single retry', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    await page.route('**/v1/events**', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          type: 'about:blank',
          title: 'Unauthorized',
          status: 401,
          detail: 'Expired session',
        }),
      });
    });
    // The keycloak-js SSO session is still alive, so the automatic sign-in can
    // round-trip quickly; observe the login initiation instead of a transient
    // address-bar state.
    const loginInitiated = page.waitForRequest(
      (request) =>
        request.url().includes('/protocol/openid-connect/auth') &&
        request.url().includes('client_id=audit-console'),
      { timeout: 20_000 },
    );
    await page.reload();
    await loginInitiated;
    await page.unroute('**/v1/events**');

    await page.waitForURL(`${CONSOLE_ORIGIN}/events`, { timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible({
      timeout: 20_000,
    });
  });

  test('detects sign-out in another tab on the next refresh/reload', async ({
    context,
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    const secondTab = await context.newPage();
    await secondTab.goto(`${CONSOLE_ORIGIN}/events`);
    // Same browser SSO session: the opportunistic silent check signs in.
    await expect(
      secondTab.getByRole('heading', { name: 'Audit Events' }),
    ).toBeVisible({ timeout: 20_000 });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(CONSOLE_POST_LOGOUT_URI);

    await secondTab.reload();
    await expect(
      secondTab.getByRole('heading', { name: 'Sign in' }),
    ).toBeVisible({ timeout: 20_000 });
    await secondTab.close();
  });

  test('backs out to the sign-in screen with no audit data after logout', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(CONSOLE_POST_LOGOUT_URI);

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toHaveCount(0);
    expect(await page.locator('table').count()).toBe(0);
  });

  test('rejects an already-consumed post-logout state after a successful logout', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    let postedState: string | null = null;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === KEYCLOAK_LOGOUT_URL) {
        postedState = new URLSearchParams(request.postData() ?? '').get('state');
      }
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(CONSOLE_POST_LOGOUT_URI);
    expect(postedState).not.toBeNull();

    // Remove the existing suppression marker so the replay is judged only by
    // the already-consumed one-time state record.
    await page.evaluate(() => {
      window.sessionStorage.removeItem(
        'audit-console.auth.silent-sso-suppressed',
      );
    });

    await page.goto(
      `${CONSOLE_ORIGIN}/?state=${encodeURIComponent(
        postedState as unknown as string,
      )}`,
    );
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('status')).toContainText(
      'could not be verified',
    );
    expect(page.url()).toBe(CONSOLE_POST_LOGOUT_URI);
    expect(
      await page.evaluate(() =>
        window.sessionStorage.getItem('audit-console.auth.silent-sso-suppressed'),
      ),
    ).toBe('1');
  });

  test('fails closed on a discovery issuer mismatch with no logout form POST', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    let logoutPosts = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === KEYCLOAK_LOGOUT_URL) {
        logoutPosts += 1;
      }
    });

    await page.route('**/.well-known/openid-configuration', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          issuer: `${KEYCLOAK_ORIGIN}/realms/other`,
          end_session_endpoint: KEYCLOAK_LOGOUT_URL,
        }),
      });
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(
      'Sign-out could not be completed',
    );
    expect(page.url()).toBe(`${CONSOLE_ORIGIN}/events`);
    expect(logoutPosts).toBe(0);
    await page.unroute('**/.well-known/openid-configuration');
  });

  test('completes a second tab login flow against shared adapter storage', async ({
    context,
    page,
  }) => {
    const second = await context.newPage();
    try {
      // Both tabs are open and signed out at the same time. Keycloak's single
      // auth-session cookie makes simultaneous form submissions in one browser
      // context invalid, so complete the first tab, then let the second tab run
      // its own flow against the shared localStorage callback records.
      await Promise.all([openSignIn(page), openSignIn(second)]);
      await clickSignInAndAuthenticate(page, READER);
      await expect(
        page.getByRole('heading', { name: 'Audit Events' }),
      ).toBeVisible({ timeout: 20_000 });

      await signInFromExistingSso(second);
      await expect(
        second.getByRole('heading', { name: 'Audit Events' }),
      ).toBeVisible({ timeout: 20_000 });
      await expectCallbackParametersRemoved(page);
      await expectCallbackParametersRemoved(second);
    } finally {
      await second.close();
    }
  });

  test('fails closed with a sanitized message when logout discovery is unavailable', async ({
    page,
  }) => {
    await openSignIn(page);
    await clickSignInAndAuthenticate(page, READER);
    await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();

    await page.route('**/.well-known/openid-configuration', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{}',
      });
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(
      'Sign-out could not be completed',
    );
    expect(page.url()).toBe(`${CONSOLE_ORIGIN}/events`);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.unroute('**/.well-known/openid-configuration');
  });

  test('registered redirect URIs remain exact and query-free', () => {
    expect(CONSOLE_REDIRECT_URI).toBe(`${CONSOLE_ORIGIN}/auth/callback`);
    expect(CONSOLE_SILENT_CHECK_URI).toBe(
      `${CONSOLE_ORIGIN}/silent-check-sso.html`,
    );
    expect(CONSOLE_POST_LOGOUT_URI).toBe(`${CONSOLE_ORIGIN}/`);
    expect(CONSOLE_URL).toBe(`${CONSOLE_ORIGIN}/`);
    for (const uri of [CONSOLE_REDIRECT_URI, CONSOLE_SILENT_CHECK_URI]) {
      expect(new URL(uri).search).toBe('');
    }
  });
});
