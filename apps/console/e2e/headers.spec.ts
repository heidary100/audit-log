import { expect, test } from '@playwright/test';
import { CONSOLE_ORIGIN } from './support/endpoints.ts';

test.describe.configure({ timeout: 60_000 });

test('development console document and silent-check headers are scoped safely', async ({
  request,
}) => {
  for (const path of ['/events', '/events/11111111-1111-4111-8111-111111111111', '/batches', '/']) {
    const response = await request.get(`${CONSOLE_ORIGIN}${path}`, {
      headers: { accept: 'text/html,application/xhtml+xml' },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['x-content-type-options']).toBe('nosniff');
  }

  const silentCheck = await request.get(
    `${CONSOLE_ORIGIN}/silent-check-sso.html`,
  );
  expect(silentCheck.status()).toBe(200);
  const silentHeaders = silentCheck.headers();
  expect(silentHeaders['x-frame-options']).toBe('SAMEORIGIN');
  expect(silentHeaders['content-security-policy']).toContain(
    "frame-ancestors 'self'",
  );
  expect(silentHeaders['cache-control']).toBe('no-store');
  expect(silentHeaders['referrer-policy']).toBe('no-referrer');
  expect(silentHeaders['x-content-type-options']).toBe('nosniff');

  const silentScript = await request.get(
    `${CONSOLE_ORIGIN}/silent-check-sso.js`,
  );
  expect(silentScript.status()).toBe(200);
  expect(silentScript.headers()['cache-control']).toBe('no-store');
  expect(silentScript.headers()['x-frame-options']).toBe('SAMEORIGIN');
});

test('non-document development assets are not given document framing headers', async ({
  request,
}) => {
  const viteClient = await request.get(`${CONSOLE_ORIGIN}/@vite/client`);
  expect(viteClient.status()).toBe(200);
  const headers = viteClient.headers();
  expect(headers['x-frame-options']).toBeUndefined();
  expect(headers['cache-control']).not.toBe('no-store');
});
