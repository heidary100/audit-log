import { expect, test } from '@playwright/test';
import {
  countUserSessions,
  revokeUserSessions,
} from './harness/keycloak-admin.ts';
import { KEYCLOAK_ORIGIN } from './support/endpoints.ts';
import { READER, signIn } from './support/browser-auth.ts';

test.describe.configure({ timeout: 180_000 });

test('a real Keycloak session revocation expires the console session', async ({
  page,
}) => {
  // Control page time so the real proactive refresh fires without a multi-
  // minute wall-clock wait; network and Keycloak remain real.
  await page.clock.install({ time: new Date() });
  const authenticatedRequests: boolean[] = [];
  let sawAuthenticatedRequest = false;
  page.on('request', (request) => {
    if (!request.url().includes('/v1/events')) return;
    const authenticated = request.headers()['authorization'] !== undefined;
    authenticatedRequests.push(authenticated);
    if (authenticated) sawAuthenticatedRequest = true;
  });
  await signIn(page);
  await expect(page.getByRole('table')).toBeVisible();
  await expect.poll(() => sawAuthenticatedRequest).toBe(true);

  // Observe the app's suppressed-session-loss path instead of following the
  // automatic Keycloak redirect. This is an app-owned state, not a mock.
  await page.evaluate(() => {
    window.sessionStorage.setItem(
      'audit-console.auth.silent-sso-suppressed',
      '1',
    );
  });

  expect(await countUserSessions(READER.username)).toBeGreaterThan(0);
  await revokeUserSessions(READER.username);
  expect(await countUserSessions(READER.username)).toBe(0);

  const refreshResponse = page.waitForResponse(
    (response) =>
      response.url().startsWith(
        `${KEYCLOAK_ORIGIN}/realms/audit-dev/protocol/openid-connect/token`,
      ) &&
      response.request().method() === 'POST' &&
      (response.request().postData() ?? '').includes('grant_type=refresh_token'),
    { timeout: 30_000 },
  );
  await page.clock.fastForward(310_000);
  const refresh = await refreshResponse;
  expect(refresh.status()).toBeGreaterThanOrEqual(400);

  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByText('You have been signed out.')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByText('Audit Events')).toHaveCount(0);

  const storageContainsJwt = await page.evaluate(() => {
    const storage = {
      local: Object.entries(window.localStorage),
      session: Object.entries(window.sessionStorage),
      cookie: document.cookie,
    };
    return JSON.stringify(storage).includes('eyJ');
  });
  expect(storageContainsJwt).toBe(false);

  authenticatedRequests.length = 0;
  const unauthenticatedStatus = await page.evaluate(async () => {
    const response = await fetch('/v1/events', {
      headers: { Accept: 'application/problem+json' },
      credentials: 'omit',
    });
    return response.status;
  });
  expect(unauthenticatedStatus).toBe(401);
  expect(authenticatedRequests.filter(Boolean)).toHaveLength(0);

  // A late history/session event must not restore audit data or a token.
  await page.evaluate(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await page.clock.fastForward(2_000);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});
