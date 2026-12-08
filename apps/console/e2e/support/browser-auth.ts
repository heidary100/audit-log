import { expect, type Page } from '@playwright/test';
import { CONSOLE_ORIGIN } from './endpoints.ts';

export const READER = {
  username: process.env.E2E_AUDIT_READER_USERNAME ?? 'audit-reader',
  password: process.env.E2E_AUDIT_READER_PASSWORD ?? 'audit-reader-dev-password',
} as const;

/** Sign in through the real isolated Keycloak login form. */
export async function signIn(
  page: Page,
  path = '/events',
  expectedHeading: string | RegExp = 'Audit Events',
): Promise<void> {
  await page.goto(`${CONSOLE_ORIGIN}${path}`);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Sign in with Keycloak' }).click();
  await page.waitForURL(/\/realms\/audit-dev\/protocol\/openid-connect\/auth/, {
    timeout: 15_000,
  });
  await page.locator('#username').fill(READER.username);
  await page.locator('#password').fill(READER.password);
  await page.locator('#kc-login').click();
  await page.waitForFunction(
    (origin) =>
      window.location.origin === origin &&
      !window.location.pathname.startsWith('/auth/callback'),
    CONSOLE_ORIGIN,
    { timeout: 20_000 },
  );
  await expect(page.getByRole('heading', { name: expectedHeading })).toBeVisible({
    timeout: 20_000,
  });
}
