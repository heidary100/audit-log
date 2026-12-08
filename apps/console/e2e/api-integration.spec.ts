import { expect, test } from '@playwright/test';
import {
  getAccessTokenFor,
  noRoleCredentials,
  readerCredentials,
} from './harness/visibility.ts';
import { API_ORIGIN } from './support/endpoints.ts';

/**
 * API-integration coverage (M4 task 4.4) against the real isolated development
 * API started by `playwright.config.ts`.
 *
 * Tokens come from the server-side synthetic Keycloak fixture helpers
 * (`audit-reader` / `audit-no-role`); no browser source, `VITE_*` value or
 * production credential is involved. The token response is never printed.
 *
 * 429 is intentionally not exercised here: the normal suite keeps the real
 * throttle enabled with a threshold above the suite's request rate. Actual
 * throttle evidence comes from `pnpm -C apps/console test:e2e:throttle` against
 * a deliberately low-limit API (see `e2e/README.md`); the deterministic UI 429
 * presentation uses `support/rate-limit.ts`. Nothing is skipped silently.
 */

const UNKNOWN_EVENT_ID = '00000000-0000-4000-8000-000000000000';
const UNKNOWN_BATCH_ID = '11111111-1111-4111-8111-111111111111';

let readerToken = '';
let noRoleToken = '';

test.beforeAll(async () => {
  readerToken = await getAccessTokenFor(readerCredentials());
  noRoleToken = await getAccessTokenFor(noRoleCredentials());
});

function bearer(token: string): Record<string, string> {
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

test.describe('audit API integration', () => {
  test('200 returns a canonical EventPage for the audit-reader user', async ({
    request,
  }) => {
    const response = await request.get(
      `${API_ORIGIN}/v1/events?order=occurredAt.desc&limit=1`,
      { headers: bearer(readerToken) },
    );

    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/json');
    const body = (await response.json()) as {
      items?: unknown;
      nextCursor?: unknown;
    };
    expect(Array.isArray(body.items)).toBe(true);
    expect(body).toHaveProperty('nextCursor');
    if (body.nextCursor !== null) {
      expect(typeof body.nextCursor).toBe('string');
      expect((body.nextCursor as string).length).toBeGreaterThan(0);
      expect((body.nextCursor as string).length).toBeLessThanOrEqual(512);
    }
  });

  test('400 returns sanitized problem details for an out-of-range limit', async ({
    request,
  }) => {
    const response = await request.get(`${API_ORIGIN}/v1/events?limit=201`, {
      headers: bearer(readerToken),
    });

    expect(response.status()).toBe(400);
    expect(response.headers()['content-type']).toContain(
      'application/problem+json',
    );
    const body = (await response.json()) as { status?: number; detail?: string };
    expect(body.status).toBe(400);
    expect(body.detail).toContain('limit');
  });

  test('401 rejects a request without a bearer token', async ({ request }) => {
    const response = await request.get(`${API_ORIGIN}/v1/events`, {
      headers: { Accept: 'application/json' },
    });

    expect(response.status()).toBe(401);
    expect(response.headers()['content-type']).toContain(
      'application/problem+json',
    );
  });

  test('403 rejects an authenticated user without the audit-read role', async ({
    request,
  }) => {
    const response = await request.get(`${API_ORIGIN}/v1/events`, {
      headers: bearer(noRoleToken),
    });

    expect(response.status()).toBe(403);
    expect(response.headers()['content-type']).toContain(
      'application/problem+json',
    );
  });

  test('404 returns not-found for an unknown event id', async ({ request }) => {
    const response = await request.get(
      `${API_ORIGIN}/v1/events/${UNKNOWN_EVENT_ID}`,
      { headers: bearer(readerToken) },
    );

    expect(response.status()).toBe(404);
    expect(response.headers()['content-type']).toContain(
      'application/problem+json',
    );
  });

  test('404 returns not-found for an unknown batch', async ({ request }) => {
    const response = await request.get(
      `${API_ORIGIN}/v1/producers/admin-console-dev/batches/${UNKNOWN_BATCH_ID}`,
      { headers: bearer(readerToken) },
    );

    expect(response.status()).toBe(404);
    expect(response.headers()['content-type']).toContain(
      'application/problem+json',
    );
  });
});
