/**
 * Separate, deliberately low-limit verification of the real API throttle.
 *
 * This is NOT part of the normal Playwright suite. Start the API with a small
 * test-only threshold, for example:
 *
 *   QUERY_RATE_LIMIT_MAX_REQUESTS=2 QUERY_RATE_LIMIT_WINDOW_SECONDS=60 \
 *     pnpm -C apps/api start:dev
 *
 * Then run:
 *
 *   pnpm -C apps/console test:e2e:throttle
 *
 * The throttle is pre-authentication, so unauthenticated `/v1/events` requests
 * exercise it without a token. Health endpoints must remain unthrottled.
 */

const DEFAULT_API_ORIGIN = 'http://127.0.0.1:3100';
const MAX_REQUESTS = 10;

function apiOrigin(): string {
  const configured = process.env['E2E_API_URL'];
  return (configured !== undefined && configured.length > 0
    ? configured
    : DEFAULT_API_ORIGIN
  ).replace(/\/+$/, '');
}

function assertLoopback(origin: string): void {
  const hostname = new URL(origin).hostname;
  if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '[::1]') {
    throw new Error(
      `Refusing to verify throttling against a non-loopback API origin (${origin}). ` +
        'This script is for the isolated development stack only.',
    );
  }
}

interface ThrottleResult {
  readonly statuses: number[];
  readonly rateLimitedStatus: number;
  readonly retryAfter: string | null;
  readonly problemStatus: unknown;
  readonly healthStatus: number;
}

async function run(): Promise<ThrottleResult> {
  const origin = apiOrigin();
  assertLoopback(origin);

  const statuses: number[] = [];
  let rateLimited: Response | undefined;
  for (let index = 0; index < MAX_REQUESTS; index += 1) {
    const response = await fetch(`${origin}/v1/events`, {
      headers: { Accept: 'application/problem+json' },
      cache: 'no-store',
    });
    statuses.push(response.status);
    if (response.status === 429) {
      rateLimited = response;
      break;
    }
  }

  if (rateLimited === undefined) {
    throw new Error(
      `No 429 was observed after ${String(MAX_REQUESTS)} unauthenticated /v1/events requests. ` +
        'The normal suite intentionally uses a high test threshold. To verify actual throttling, ' +
        'start the API separately with a deliberately low test threshold:\n' +
        '  QUERY_RATE_LIMIT_MAX_REQUESTS=2 QUERY_RATE_LIMIT_WINDOW_SECONDS=60 pnpm -C apps/api start:dev\n' +
        `Observed statuses: ${statuses.join(', ')}`,
    );
  }

  const retryAfter = rateLimited.headers.get('retry-after');
  if (retryAfter === null || !/^[1-9][0-9]*$/.test(retryAfter)) {
    throw new Error(
      `The 429 response must include a positive integer Retry-After header (got ${String(retryAfter)}).`,
    );
  }

  const contentType = rateLimited.headers.get('content-type') ?? '';
  if (!contentType.includes('application/problem+json')) {
    throw new Error(
      `The 429 response must use application/problem+json (got ${contentType || '<missing>'}).`,
    );
  }
  const problem = (await rateLimited.json()) as { status?: unknown };
  if (problem.status !== 429) {
    throw new Error('The 429 problem body must report status 429.');
  }

  // Health endpoints are never throttled; prove the API still answers after
  // the window has been exhausted for `/v1`.
  const health = await fetch(`${origin}/health/live`, { cache: 'no-store' });
  if (health.status !== 200) {
    throw new Error(
      `Health/live must remain 200 after the /v1 throttle is exhausted (got ${String(health.status)}).`,
    );
  }

  return {
    statuses,
    rateLimitedStatus: rateLimited.status,
    retryAfter,
    problemStatus: problem.status,
    healthStatus: health.status,
  };
}

run()
  .then((result) => {
    process.stdout.write(
      `${JSON.stringify(
        {
          message: 'Real API throttle verified (test-only low-limit instance).',
          ...result,
        },
        null,
        2,
      )}\n`,
    );
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`API throttle verification failed: ${message}\n`);
    process.exitCode = 1;
  });
