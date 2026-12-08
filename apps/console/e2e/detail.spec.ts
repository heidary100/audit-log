import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  createFixtureRun,
  publishScenario,
  waitForEventVisible,
  type PublishedScenario,
} from './harness/index.ts';
import { CONSOLE_ORIGIN } from './support/endpoints.ts';
import { signIn } from './support/browser-auth.ts';

test.describe.configure({ timeout: 120_000 });

let redacted: PublishedScenario;
let failedLogin: PublishedScenario;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const run = createFixtureRun();
  redacted = await publishScenario('redacted-entity-update', { run });
  failedLogin = await publishScenario('failed-login-unresolved', { run });
  await waitForEventVisible(redacted.events[0]!.eventId, { timeoutMs: 60_000 });
  await waitForEventVisible(failedLogin.events[0]!.eventId, {
    timeoutMs: 60_000,
  });
});

function detailPath(scenario: PublishedScenario): string {
  return `/events/${scenario.events[0]!.eventId}`;
}

function eventRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/v1/events/')) urls.push(request.url());
  });
  return urls;
}

async function assertNoSeriousAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter(
    (violation) =>
      violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(serious).toEqual([]);
}

test('renders a redacted entity event safely and deeply linked', async ({
  page,
}) => {
  const messages: string[] = [];
  page.on('console', (message) => messages.push(message.text()));
  page.on('pageerror', (error) => messages.push(error.message));

  await signIn(page, detailPath(redacted), 'Stored envelope');

  await expect(page.getByText('Redaction applied')).toBeVisible();
  await expect(page.getByText('/change/after/apiKey')).toBeVisible();
  await expect(page.getByText('/change/after/password')).toBeVisible();
  await expect(page.getByText('/metadata/token')).toBeVisible();
  await expect(page.getByText('Synthetic Redacted User')).toBeVisible();
  expect((await page.locator('body').innerText()).match(/\[REDACTED\]/g)?.length).toBeGreaterThanOrEqual(3);

  const html = await page.content();
  for (const secret of [
    'synthetic-api-key',
    'synthetic-token',
    'before-secret',
    'after-secret',
  ]) {
    expect(html).not.toContain(secret);
    expect(messages.join('\n')).not.toContain(secret);
  }

  await assertNoSeriousAxeViolations(page);

  const back = page.getByRole('link', { name: '← Back to events' }).first();
  await back.focus();
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Audit Events' })).toBeVisible();
});

test('renders an authentication event without entity or change sections', async ({
  page,
}) => {
  await signIn(page, detailPath(failedLogin), 'Stored envelope');

  await expect(page.getByText('AUTHENTICATION')).toBeVisible();
  await expect(page.getByText('LOGIN', { exact: true })).toBeVisible();
  await expect(page.getByText('AUTH_INVALID_CREDENTIALS')).toBeVisible();
  await expect(page.getByText('Invalid username or password.')).toBeVisible();
  await expect(page.getByText('2001:db8::7')).toBeVisible();
  const actor = page.getByRole('region', { name: 'Actor' });
  await expect(actor.getByText('Not recorded')).toBeVisible();
  await expect(page.getByText('/actor/identifier')).toBeVisible();
  await expect(page.getByText('unknown.user')).toHaveCount(0);
  await expect(
    page.getByText('The entity is explicitly null for this event.'),
  ).toBeVisible();
  await expect(
    page.getByText('The change is explicitly null for this event.'),
  ).toBeVisible();
  await assertNoSeriousAxeViolations(page);
});

test('rejects a malformed event ID without a detail request', async ({
  page,
}) => {
  await signIn(page);
  const requests = eventRequests(page);
  await page.goto(`${CONSOLE_ORIGIN}/events/not-a-uuid`);

  await expect(
    page.getByRole('heading', { name: 'Invalid event identifier' }),
  ).toBeVisible();
  expect(requests).toEqual([]);
});

test('shows a not-found state for an unknown canonical ID', async ({ page }) => {
  await signIn(
    page,
    '/events/00000000-0000-4000-8000-000000000000',
    'Event not found',
  );
  await expect(page.getByRole('heading', { name: 'Event not found' })).toBeVisible();
});

test('recovers from a transient 5xx detail response', async ({ page }) => {
  await signIn(page, detailPath(redacted), 'Stored envelope');
  const pattern = `**/v1/events/${redacted.events[0]!.eventId}`;

  await page.route(pattern, (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      body: JSON.stringify({ title: 'Unavailable', status: 503, detail: 'Temporary outage' }),
    }),
  );
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Could not load the event' }),
  ).toBeVisible();
  await page.unroute(pattern);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Stored envelope')).toBeVisible();
});

test('recovers from a network detail failure', async ({ page }) => {
  await signIn(page, detailPath(redacted), 'Stored envelope');
  const pattern = `**/v1/events/${redacted.events[0]!.eventId}`;

  await page.route(pattern, (route) => route.abort('failed'));
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Could not load the event' }),
  ).toBeVisible();
  await page.unroute(pattern);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Stored envelope')).toBeVisible();
});

test('shows a bounded 429 detail state and retries after the window', async ({
  page,
}) => {
  await signIn(page, detailPath(redacted), 'Stored envelope');
  const pattern = `**/v1/events/${redacted.events[0]!.eventId}`;

  await page.route(pattern, (route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/problem+json',
      headers: { 'retry-after': '2' },
      body: JSON.stringify({ title: 'Too many requests', status: 429 }),
    }),
  );
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Too many audit requests' }),
  ).toBeVisible();
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeDisabled();
  await page.waitForTimeout(2_200);
  await expect(retry).not.toBeDisabled();
  await page.unroute(pattern);
  await retry.click();
  await expect(page.getByText('Stored envelope')).toBeVisible();
});
