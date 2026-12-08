import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  createFixtureRun,
  publishScenario,
  waitForBatchVisible,
  waitForEventVisible,
  type PublishedScenario,
} from './harness/index.ts';
import {
  BYPASS_CONSOLE_ORIGIN,
  CONSOLE_ORIGIN,
} from './support/endpoints.ts';
import { signIn } from './support/browser-auth.ts';

test.describe.configure({ timeout: 180_000 });

const PRODUCER = 'admin-console-dev';

let redacted: PublishedScenario;
let batch: PublishedScenario;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const run = createFixtureRun();
  redacted = await publishScenario('redacted-entity-update', { run });
  batch = await publishScenario('batch-complete-partial', { run });
  await waitForEventVisible(redacted.events[0]!.eventId, { timeoutMs: 90_000 });
  await waitForBatchVisible(PRODUCER, batch.batchId!, {
    timeoutMs: 90_000,
    until: (result) => result.status === 'COMPLETE',
  });
});

async function scan(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter(
    (violation) =>
      violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(
    serious.map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => node.target),
    })),
  ).toEqual([]);
}

async function darken(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(
    page.getByRole('button', { name: 'Switch to light theme' }),
  ).toBeVisible();
  // Let the 150ms color transitions settle; axe must see final token values.
  await page.waitForTimeout(350);
}

async function setNarrow(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
}

async function setDesktop(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('explorer passes axe in both themes and desktop/narrow viewports', async ({
  page,
}) => {
  await signIn(page);
  await expect(page.getByRole('table')).toBeVisible();
  await scan(page);

  await setNarrow(page);
  await scan(page);

  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByLabel('Event filters panel')).toBeVisible();
  await scan(page);
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Event filters panel')).not.toBeVisible();

  await darken(page);
  await scan(page);

  await setDesktop(page);
  await scan(page);
});

test('event detail passes axe in both themes and desktop/narrow viewports', async ({
  page,
}) => {
  await signIn(
    page,
    `/events/${redacted.events[0]!.eventId}`,
    'Stored envelope',
  );
  await scan(page);

  await setNarrow(page);
  await scan(page);

  await setDesktop(page);
  await darken(page);
  await scan(page);

  await setNarrow(page);
  await scan(page);
});

test('batch result passes axe in both themes and desktop/narrow viewports', async ({
  page,
}) => {
  await signIn(page, `/batches/${PRODUCER}/${batch.batchId}`, 'Batch result');
  await expect(page.getByText('COMPLETE', { exact: true })).toBeVisible();
  await scan(page);

  await setNarrow(page);
  await scan(page);

  await setDesktop(page);
  await darken(page);
  await scan(page);

  await setNarrow(page);
  await scan(page);
});

test('sign-in screen passes axe in both themes and desktop/narrow viewports', async ({
  browser,
}) => {
  const viewports = [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ] as const;
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const viewport of viewports) {
      const context = await browser.newContext({ colorScheme, viewport });
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.sessionStorage.setItem(
          'audit-console.auth.silent-sso-suppressed',
          '1',
        );
      });
      await page.goto(`${CONSOLE_ORIGIN}/events`);
      await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({
        timeout: 20_000,
      });
      await scan(page);
      await context.close();
    }
  }
});

test('bypass-labelled shell and its 401 state pass axe in both themes/viewports', async ({
  page,
}) => {
  await page.goto(`${BYPASS_CONSOLE_ORIGIN}/events`);
  await expect(page.getByText('Dev auth disabled')).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByRole('heading', {
      name: 'Development bypass has no bearer token',
    }),
  ).toBeVisible({ timeout: 20_000 });
  await scan(page);

  await setNarrow(page);
  await scan(page);

  await setDesktop(page);
  await darken(page);
  await scan(page);

  await setNarrow(page);
  await scan(page);
});
