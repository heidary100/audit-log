import { expect, test, type Page } from '@playwright/test';
import {
  createFixtureRun,
  publishScenario,
  waitForEventVisible,
  type PublishedScenario,
  type StoredEventResponse,
} from './harness/index.ts';
import { CONSOLE_ORIGIN } from './support/endpoints.ts';
import { signIn } from './support/browser-auth.ts';

test.describe.configure({ timeout: 120_000 });

let redacted: PublishedScenario;
let redactedStored: StoredEventResponse;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const run = createFixtureRun();
  redacted = await publishScenario('redacted-entity-update', { run });
  const failedLogin = await publishScenario('failed-login-unresolved', { run });
  redactedStored = await waitForEventVisible(redacted.events[0]!.eventId, {
    timeoutMs: 60_000,
  });
  await waitForEventVisible(failedLogin.events[0]!.eventId, {
    timeoutMs: 60_000,
  });
});

function eventRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(`${CONSOLE_ORIGIN}/v1/events`)) {
      urls.push(request.url());
    }
  });
  return urls;
}

/**
 * Traverse one history entry. Chromium can occasionally drop a same-document
 * traversal while the app is still writing router state; only in that case
 * (the entry key did not change) retry once.
 */
async function traverse(page: Page, direction: 'back' | 'forward'): Promise<void> {
  const key = (): Promise<string | null> =>
    page.evaluate(
      () =>
        (window.history.state as { key?: string } | null)?.key ?? null,
    );
  const before = await key();
  if (direction === 'back') await page.goBack();
  else await page.goForward();
  await page.waitForTimeout(150);
  if ((await key()) === before) {
    if (direction === 'back') await page.goBack();
    else await page.goForward();
  }
}

test('applies combined filters, shows chips and the incremental ordering note', async ({
  page,
}) => {
  await signIn(page);
  const status = page.getByTestId('event-query-status');
  await expect(status).toContainText('Order: occurredAt.desc');
  await expect(status).toContainText('Page size: 50');
  // The default ordering and page size are canonical defaults, not URL state.
  expect(page.url()).not.toContain('order=');
  expect(page.url()).not.toContain('limit=');
  const requests = eventRequests(page);

  await page.getByLabel('Request ID').fill(redacted.events[0]!.requestId!);
  await page.getByLabel('Category').selectOption('ENTITY');
  await page.getByLabel('Action').selectOption('UPDATE');
  await page.getByLabel('Outcome').selectOption('SUCCESS');
  await page.getByRole('button', { name: 'Apply filters' }).click();

  await expect(page.getByRole('link', { name: redacted.events[0]!.eventId })).toBeVisible();
  expect(page.url()).toContain('requestId=');
  expect(page.url()).not.toContain('cursor=');
  await expect(
    page.getByRole('button', { name: 'Remove Request ID filter' }),
  ).toBeVisible();

  await page.getByLabel('Ordering').selectOption('receivedAt.asc');
  await expect(
    page.getByText(/newest events appear after the ingestion visibility lag/i),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/order=receivedAt\.asc/);
  await expect
    .poll(() =>
      requests.some(
        (url) => new URL(url).searchParams.get('order') === 'receivedAt.asc',
      ),
    )
    .toBe(true);

  await page.getByRole('button', { name: 'Remove Request ID filter' }).click();
  await expect(page).not.toHaveURL(/requestId=/);
  await expect(page.getByTestId('event-query-status')).toContainText(
    /Showing [1-9][0-9]* events?/,
  );
  await page.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(page).toHaveURL(`${CONSOLE_ORIGIN}/events`);
});

test('paginates with history-state cursors, back/forward, reload and new tab', async ({
  page,
  context,
}) => {
  await signIn(page);
  await page.getByLabel('Producer').fill('admin-console-dev');
  await page.getByLabel('Page size').fill('1');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('table')).toBeVisible();

  const requests = eventRequests(page);
  const firstPageEvent = await page
    .getByRole('link', { name: /[0-9a-f-]{36}/ })
    .first()
    .textContent();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect.poll(() => requests.some((url) => url.includes('cursor='))).toBe(true);
  expect(page.url()).not.toContain('cursor=');

  // React Router persists `location.state` as `history.state.usr`; the cursor
  // must be there (tagged with its query) and never in the document URL.
  const routerStateAfterNext = await page.evaluate(
    () =>
      (window.history.state as { usr?: Record<string, string> } | null)?.usr ??
      null,
  );
  expect(routerStateAfterNext?.['auditConsole.eventsCursor']).toBeTruthy();
  expect(routerStateAfterNext?.['auditConsole.eventsQuery']).toBe(
    'producerId=admin-console-dev&limit=1',
  );

  const reloadBaseline = requests.length;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();
  await expect
    .poll(() =>
      requests
        .slice(reloadBaseline)
        .some((url) => new URL(url).searchParams.has('cursor')),
    )
    .toBe(true);
  // The request alone does not prove the next page rendered; wait until the
  // first row actually changes before recording the page-2 event.
  await expect
    .poll(() =>
      page
        .getByRole('link', { name: /[0-9a-f-]{36}/ })
        .first()
        .textContent(),
    )
    .not.toBe(firstPageEvent);
  const secondPageEvent = await page
    .getByRole('link', { name: /[0-9a-f-]{36}/ })
    .first()
    .textContent();

  await traverse(page, 'back');
  await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByRole('link', { name: /[0-9a-f-]{36}/ })
        .first()
        .textContent(),
    )
    .toBe(firstPageEvent);
  expect(page.url()).not.toContain('cursor=');

  await traverse(page, 'forward');
  await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(
    page.getByRole('link', { name: /[0-9a-f-]{36}/ }).first(),
  ).toHaveText(secondPageEvent ?? '');
  expect(page.url()).not.toContain('cursor=');

  const direct = await context.newPage();
  await direct.goto(`${CONSOLE_ORIGIN}/events?producerId=admin-console-dev&limit=1`);
  await expect(direct.getByRole('heading', { name: 'Audit Events' })).toBeVisible({
    timeout: 20_000,
  });
  expect(direct.url()).not.toContain('cursor=');
  await direct.close();
});

test('shows no-match and recovers from a transient 5xx', async ({ page }) => {
  await signIn(page);
  await page.getByLabel('Request ID').fill('does-not-exist');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByText('No events matched')).toBeVisible();

  let first = true;
  await page.route('**/v1/events**', async (route) => {
    if (first) {
      first = false;
      await route.fulfill({
        status: 503,
        contentType: 'application/problem+json',
        body: JSON.stringify({ title: 'Unavailable', status: 503, detail: 'Temporary outage' }),
      });
      return;
    }
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Could not load audit events' })).toBeVisible();
  await page.unroute('**/v1/events**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No events matched')).toBeVisible();

  await page.route('**/v1/events**', (route) => route.abort('failed'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Could not load audit events' })).toBeVisible();
  await page.unroute('**/v1/events**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('No events matched')).toBeVisible();
});

test('shows a bounded 429 countdown and manual retry without a header', async ({ page }) => {
  await signIn(page);

  let first = true;
  await page.route('**/v1/events**', async (route) => {
    if (first) {
      first = false;
      await route.fulfill({
        status: 429,
        contentType: 'application/problem+json',
        headers: { 'retry-after': '2' },
        body: JSON.stringify({ title: 'Too many requests', status: 429 }),
      });
      return;
    }
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Too many audit requests' })).toBeVisible();
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeDisabled();
  await page.waitForTimeout(2_200);
  await expect(retry).not.toBeDisabled();
  await page.unroute('**/v1/events**');
  await retry.click();
  await expect(page.getByRole('table')).toBeVisible();

  await page.route('**/v1/events**', async (route) => {
    await route.fulfill({
      status: 429,
      contentType: 'application/problem+json',
      body: JSON.stringify({ title: 'Too many requests', status: 429 }),
    });
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Too many audit requests' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).not.toBeDisabled();
  await page.unroute('**/v1/events**');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('table')).toBeVisible();
});

test('recovers from an invalid cursor response', async ({ page }) => {
  await signIn(page);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(`${CONSOLE_ORIGIN}/v1/events`)) {
      requests.push(request.url());
    }
  });

  let first = true;
  await page.route('**/v1/events**', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('cursor')) {
      await route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        body: JSON.stringify({ title: 'Invalid cursor', status: 400, detail: 'Invalid cursor' }),
      });
      return;
    }
    if (first) {
      first = false;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [redactedStored],
          nextCursor: 'invalid-cursor',
        }),
      });
      return;
    }
    await route.continue();
  });

  await page.reload();
  await expect(page.getByRole('link', { name: redacted.events[0]!.eventId })).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('heading', { name: 'The audit query was rejected' })).toBeVisible();
  await page.unroute('**/v1/events**');
  const retryBaseline = requests.length;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect
    .poll(() =>
      requests
        .slice(retryBaseline)
        .some((url) => !new URL(url).searchParams.has('cursor')),
    )
    .toBe(true);
  expect(page.url()).not.toContain('cursor=');
});
