import type { Page } from '@playwright/test';

/**
 * Deterministic, route-intercepted 429 fixture for later console UI tests.
 * This exercises the browser's rate-limited presentation without changing the
 * real API throttle or waiting for a live limit window.
 */

export interface RateLimitFixtureOptions {
  /** Omit or set null to return 429 without a Retry-After header. */
  readonly retryAfterSeconds?: number | null;
  readonly detail?: string;
  /** Playwright route matcher; defaults to all `/v1` GET requests. */
  readonly match?: string;
}

export function rateLimitedProblem(detail: string): {
  type: string;
  title: string;
  status: number;
  detail: string;
} {
  return {
    type: 'about:blank',
    title: 'Too Many Requests',
    status: 429,
    detail,
  };
}

/** Install a 429 route fixture; returns the matcher for later unroute. */
export async function interceptRateLimit(
  page: Page,
  options: RateLimitFixtureOptions = {},
): Promise<string> {
  const match = options.match ?? '**/v1/**';
  const detail =
    options.detail ?? 'The audit query rate limit was exceeded. Try again later.';

  await page.route(match, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const headers: Record<string, string> = {
      'content-type': 'application/problem+json',
    };
    if (
      options.retryAfterSeconds !== undefined &&
      options.retryAfterSeconds !== null
    ) {
      headers['retry-after'] = String(options.retryAfterSeconds);
    }
    await route.fulfill({
      status: 429,
      headers,
      body: JSON.stringify(rateLimitedProblem(detail)),
    });
  });

  return match;
}

export async function clearRateLimit(
  page: Page,
  match = '**/v1/**',
): Promise<void> {
  await page.unroute(match);
}
