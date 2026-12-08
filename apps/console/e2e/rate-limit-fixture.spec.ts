import { expect, test } from '@playwright/test';
import {
  clearRateLimit,
  interceptRateLimit,
} from './support/rate-limit.ts';

/**
 * Self-test for the deterministic route-intercepted 429 fixture used by later
 * explorer/detail/batch UI tests. It proves the helper returns problem details
 * with and without a Retry-After header without touching the real API throttle.
 */
test.describe('route-intercepted 429 fixture', () => {
  test('returns a 429 problem response with Retry-After', async ({ page }) => {
    // A static same-origin page avoids the React app's post-load navigation
    // destroying the evaluate execution context.
    await page.goto('/silent-check-sso.html');
    const match = await interceptRateLimit(page, { retryAfterSeconds: 30 });
    try {
      const result = await page.evaluate(async () => {
        const response = await fetch('/v1/events');
        return {
          status: response.status,
          retryAfter: response.headers.get('retry-after'),
          contentType: response.headers.get('content-type'),
          body: (await response.json()) as { status?: unknown; title?: unknown },
        };
      });
      expect(result.status).toBe(429);
      expect(result.retryAfter).toBe('30');
      expect(result.contentType).toContain('application/problem+json');
      expect(result.body.status).toBe(429);
      expect(result.body.title).toBe('Too Many Requests');
    } finally {
      await clearRateLimit(page, match);
    }
  });

  test('returns a 429 problem response without Retry-After', async ({ page }) => {
    await page.goto('/silent-check-sso.html');
    const match = await interceptRateLimit(page, { retryAfterSeconds: null });
    try {
      const result = await page.evaluate(async () => {
        const response = await fetch('/v1/events');
        return {
          status: response.status,
          retryAfter: response.headers.get('retry-after'),
          body: (await response.json()) as { detail?: unknown },
        };
      });
      expect(result.status).toBe(429);
      expect(result.retryAfter).toBeNull();
      expect(typeof result.body.detail).toBe('string');
    } finally {
      await clearRateLimit(page, match);
    }
  });
});
