import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  createFixtureRun,
  publishScenario,
  waitForBatchVisible,
  type PublishedScenario,
} from './harness/index.ts';
import { CONSOLE_ORIGIN } from './support/endpoints.ts';
import { signIn } from './support/browser-auth.ts';

test.describe.configure({ timeout: 180_000 });

const PRODUCER = 'admin-console-dev';

let completePartial: PublishedScenario;
let inProgress: PublishedScenario;
let integrity: PublishedScenario;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const run = createFixtureRun();
  completePartial = await publishScenario('batch-complete-partial', { run });
  inProgress = await publishScenario('batch-partial', { run });
  integrity = await publishScenario('batch-duplicate-sequence', { run });

  await waitForBatchVisible(PRODUCER, completePartial.batchId!, {
    timeoutMs: 90_000,
    until: (result) => result.status === 'COMPLETE',
  });
  await waitForBatchVisible(PRODUCER, inProgress.batchId!, {
    timeoutMs: 90_000,
    until: (result) => result.status === 'IN_PROGRESS',
  });
  await waitForBatchVisible(PRODUCER, integrity.batchId!, {
    timeoutMs: 90_000,
    until: (result) => result.status === 'INTEGRITY_ERROR',
  });
});

function batchPath(batchId: string): string {
  return `/batches/${PRODUCER}/${batchId}`;
}

async function assertNoSeriousAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter(
    (violation) =>
      violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(serious).toEqual([]);
}

test('opens the batch from an event detail link', async ({ page }) => {
  const eventId = completePartial.events[0]!.eventId;
  await signIn(page, `/events/${eventId}`, 'Stored envelope');

  await page.getByRole('link', { name: 'Open the derived batch result' }).click();
  await expect(page.getByRole('heading', { name: 'Batch result' })).toBeVisible();
  await expect(page).toHaveURL(
    `${CONSOLE_ORIGIN}/batches/${PRODUCER}/${completePartial.batchId}`,
  );
  await expect(page.getByText('COMPLETE')).toBeVisible();
  await expect(page.getByText('PARTIAL')).toBeVisible();
  await assertNoSeriousAxeViolations(page);
});

test('looks up a complete partial-success batch from the form', async ({ page }) => {
  await signIn(page, '/batches', 'Batch result');
  await page.getByLabel('Producer ID').fill(PRODUCER);
  await page.getByLabel('Batch ID').fill(completePartial.batchId!);
  await page.getByRole('button', { name: 'Look up batch' }).click();

  await expect(page).toHaveURL(
    `${CONSOLE_ORIGIN}/batches/${PRODUCER}/${completePartial.batchId}`,
  );
  await expect(page.getByText('COMPLETE')).toBeVisible();
  await expect(page.getByText('PARTIAL')).toBeVisible();
  await expect(page.getByText('No integrity issue was reported.')).toBeVisible();
  await expect(page.getByText('Declared total', { exact: true })).toBeVisible();
});

test('presents an in-progress batch without an overall outcome', async ({ page }) => {
  await signIn(page, batchPath(inProgress.batchId!), 'Batch result');
  await expect(page.getByText('IN_PROGRESS')).toBeVisible();
  await expect(
    page.getByText(/not defined for a batch that is still in progress/),
  ).toBeVisible();
  await expect(page.getByText('SUCCESS', { exact: true })).toHaveCount(0);
  await expect(page.getByText('FAILURE', { exact: true })).toHaveCount(0);
  await assertNoSeriousAxeViolations(page);
});

test('presents an integrity-error batch with its issue and no outcome', async ({
  page,
}) => {
  await signIn(page, batchPath(integrity.batchId!), 'Batch result');
  await expect(page.getByText('INTEGRITY_ERROR')).toBeVisible();
  await expect(
    page.getByText(/suppressed by the integrity issues below/),
  ).toBeVisible();
  await expect(page.getByText('DUPLICATE_SEQUENCE')).toBeVisible();
  await expect(page.getByText('SUCCESS', { exact: true })).toHaveCount(0);
  await assertNoSeriousAxeViolations(page);
});

test('shows a not-found batch with a correction form', async ({ page }) => {
  await signIn(
    page,
    batchPath('00000000-0000-4000-8000-000000000000'),
    'Batch result',
  );
  await expect(page.getByRole('heading', { name: 'Batch not found' })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Batch lookup' })).toBeVisible();
});

test('recovers from a transient 5xx batch response', async ({ page }) => {
  await signIn(page, batchPath(completePartial.batchId!), 'Batch result');
  const pattern = `**/v1/producers/${PRODUCER}/batches/${completePartial.batchId}`;
  await page.route(pattern, (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      body: JSON.stringify({ title: 'Unavailable', status: 503 }),
    }),
  );
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Could not load the batch result' }),
  ).toBeVisible();
  await page.unroute(pattern);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('COMPLETE')).toBeVisible();
});

test('recovers from a network batch failure', async ({ page }) => {
  await signIn(page, batchPath(completePartial.batchId!), 'Batch result');
  const pattern = `**/v1/producers/${PRODUCER}/batches/${completePartial.batchId}`;
  await page.route(pattern, (route) => route.abort('failed'));
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Could not load the batch result' }),
  ).toBeVisible();
  await page.unroute(pattern);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('COMPLETE')).toBeVisible();
});

test('shows a bounded 429 batch state', async ({ page }) => {
  await signIn(page, batchPath(completePartial.batchId!), 'Batch result');
  const pattern = `**/v1/producers/${PRODUCER}/batches/${completePartial.batchId}`;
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
  await expect(page.getByText('COMPLETE')).toBeVisible();
});

test('supports keyboard lookup submission', async ({ page }) => {
  await signIn(page, '/batches', 'Batch result');
  await page.getByLabel('Producer ID').fill(PRODUCER);
  await page.getByLabel('Batch ID').fill(completePartial.batchId!);
  const submit = page.getByRole('button', { name: 'Look up batch' });
  await submit.focus();
  await expect(submit).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('COMPLETE')).toBeVisible();
});
