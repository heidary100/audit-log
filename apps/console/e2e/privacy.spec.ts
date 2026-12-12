import { expect, test, type Page } from '@playwright/test';
import {
  createFixtureRun,
  publishScenario,
  waitForEventVisible,
  type PublishedScenario,
} from './harness/index.ts';
import {
  CONSOLE_ORIGIN,
  KEYCLOAK_ORIGIN,
} from './support/endpoints.ts';
import { signIn } from './support/browser-auth.ts';

test.describe.configure({ timeout: 180_000 });

let redacted: PublishedScenario;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const run = createFixtureRun();
  redacted = await publishScenario('redacted-entity-update', { run });
  await waitForEventVisible(redacted.events[0]!.eventId, { timeoutMs: 60_000 });
});

interface StorageDump {
  readonly url: string;
  readonly local: readonly (readonly [string, string])[];
  readonly session: readonly (readonly [string, string])[];
  readonly cookie: string;
}

async function readStorage(page: Page): Promise<StorageDump> {
  return page.evaluate(() => ({
    url: window.location.href,
    local: Object.entries(window.localStorage),
    session: Object.entries(window.sessionStorage),
    cookie: document.cookie,
  }));
}

function assertNoSensitiveStorage(
  dump: StorageDump,
  forbidden: readonly string[],
): void {
  const serialized = JSON.stringify(dump);
  for (const value of forbidden) {
    expect(serialized).not.toContain(value);
  }
  // No JWT-looking material anywhere in browser storage or JS-readable cookies.
  expect(serialized).not.toContain('eyJ');
}

test('a filtered login return is path-only and stores no filters or tokens', async ({
  page,
}) => {
  const filterValue = 'synthetic-request-that-must-not-leak';
  await signIn(page, `/events?requestId=${filterValue}&limit=1`);

  await expect(page).toHaveURL(`${CONSOLE_ORIGIN}/events`);
  expect(page.url()).not.toContain('requestId');
  expect(page.url()).not.toContain('limit');
  expect(page.url()).not.toContain('code=');
  expect(page.url()).not.toContain('state=');

  const dump = await readStorage(page);
  assertNoSensitiveStorage(dump, [
    filterValue,
    'requestId',
    'cursor',
    'code=',
  ]);
});

test('cursor and filter values stay out of the URL, storage and logs', async ({
  page,
}) => {
  const consoleMessages: string[] = [];
  page.on('console', (message) => consoleMessages.push(message.text()));
  page.on('pageerror', (error) => consoleMessages.push(error.message));

  const origins = new Set<string>();
  const eventRequests: string[] = [];
  page.on('request', (request) => {
    try {
      const url = new URL(request.url());
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        origins.add(url.origin);
      }
      if (url.pathname.startsWith('/v1/events')) {
        eventRequests.push(request.url());
      }
    } catch {
      // Ignore non-URL request targets.
    }
  });

  await signIn(page);
  await page.getByLabel('Producer').fill('admin-console-dev');
  await page.getByLabel('Page size').fill('1');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('table')).toBeVisible();

  const baseline = eventRequests.length;
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect
    .poll(() =>
      eventRequests.slice(baseline).some((url) => url.includes('cursor=')),
    )
    .toBe(true);

  const routerState = await page.evaluate(
    () =>
      (window.history.state as { usr?: Record<string, string> } | null)?.usr ??
      null,
  );
  const cursor = routerState?.['auditConsole.eventsCursor'] ?? null;
  expect(cursor).not.toBeNull();
  expect(page.url()).not.toContain('cursor=');

  const cursorRequest = eventRequests.find((url) =>
    url.includes(`cursor=${encodeURIComponent(cursor!)}`),
  );
  expect(cursorRequest).toBeDefined();
  expect(new URL(cursorRequest!).origin).toBe(CONSOLE_ORIGIN);

  const dump = await readStorage(page);
  assertNoSensitiveStorage(dump, ['cursor']);
  expect(dump.url).not.toContain('cursor');
  // Filters are intentionally shareable in the document URL, but never in
  // application storage, cookies or logs.
  expect(JSON.stringify({ ...dump, url: '' })).not.toContain(
    'admin-console-dev',
  );

  expect(consoleMessages.join('\n')).not.toContain(cursor!);
  expect(consoleMessages.join('\n')).not.toContain('eyJ');
  expect(consoleMessages.join('\n')).not.toContain('admin-console-dev');

  for (const origin of origins) {
    expect([CONSOLE_ORIGIN, KEYCLOAK_ORIGIN]).toContain(origin);
  }
});

test('event payload values and tokens never reach console logs', async ({
  page,
}) => {
  const messages: string[] = [];
  page.on('console', (message) => messages.push(message.text()));
  page.on('pageerror', (error) => messages.push(error.message));

  await signIn(
    page,
    `/events/${redacted.events[0]!.eventId}`,
    'Stored envelope',
  );
  await expect(page.getByText('Synthetic Redacted User')).toBeVisible();

  const joined = messages.join('\n');
  for (const forbidden of [
    'Synthetic Redacted User',
    'synthetic-api-key',
    'synthetic-token',
    'before-secret',
    'after-secret',
    'eyJ',
  ]) {
    expect(joined).not.toContain(forbidden);
  }
});

test('the post-logout return target is the bare console origin', async ({
  page,
}) => {
  await signIn(page);

  let logoutBody: string | null = null;
  page.on('request', (request) => {
    if (request.url().includes('/protocol/openid-connect/logout')) {
      logoutBody = request.postData();
    }
  });

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({
    timeout: 20_000,
  });
  await page.waitForURL(`${CONSOLE_ORIGIN}/`, { timeout: 20_000 });
  expect(page.url()).toBe(`${CONSOLE_ORIGIN}/`);

  expect(logoutBody).not.toBeNull();
  const params = new URLSearchParams(logoutBody!);
  expect(params.get('post_logout_redirect_uri')).toBe(`${CONSOLE_ORIGIN}/`);
  expect(params.get('post_logout_redirect_uri')).not.toContain('?');

  const dump = await readStorage(page);
  assertNoSensitiveStorage(dump, ['cursor', 'requestId']);
});
