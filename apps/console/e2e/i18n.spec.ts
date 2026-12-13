import { expect, test } from '@playwright/test';
import { BYPASS_CONSOLE_ORIGIN } from './support/endpoints.ts';

/**
 * Browser-level language/RTL evidence.
 *
 * This runs against the development-only bypass Vite instance (port 5175) so
 * the check does not depend on the Keycloak login flow. It proves the switcher
 * updates `<html lang dir>`, renders Persian labels, persists the explicit
 * choice across a reload and returns to English/LTR. The production default
 * (Persian on a first visit) is covered by the unit tests; this is not a
 * production-build browser default test.
 */
test('language switcher applies Persian RTL, persists it and restores English LTR', async ({
  page,
}) => {
  await page.goto(`${BYPASS_CONSOLE_ORIGIN}/events`);

  const html = page.locator('html');
  // Development builds default to English.
  await expect(html).toHaveAttribute('lang', 'en');
  await expect(html).toHaveAttribute('dir', 'ltr');

  await page.getByLabel('Language').selectOption('fa');

  await expect(html).toHaveAttribute('lang', 'fa');
  await expect(html).toHaveAttribute('dir', 'rtl');
  // A visible Persian label, not only the switched attribute. The header is
  // the stable authenticated chrome; content buttons may repeat the same text.
  await expect(
    page.getByRole('banner').getByRole('button', { name: 'خروج' }),
  ).toBeVisible();

  await page.reload();

  await expect(html).toHaveAttribute('lang', 'fa');
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('combobox', { name: 'زبان' })).toHaveValue('fa');

  await page.getByLabel('زبان').selectOption('en');

  await expect(html).toHaveAttribute('lang', 'en');
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(
    page.getByRole('banner').getByRole('button', { name: 'Sign out' }),
  ).toBeVisible();
});
