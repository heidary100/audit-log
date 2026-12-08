import { describe, expect, it, vi } from 'vitest';
import { ConsoleConfigurationError } from '../lib/config.js';
import { ApiClient } from './client.js';
import {
  ApiError,
  BadRequestError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  parseRetryAfterSeconds,
  RateLimitedError,
  UnauthorizedError,
} from './errors.js';

// Same origin as the jsdom test URL configured in vitest.config.ts.
const BASE = 'http://127.0.0.1:5174';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function problemResponse(status: number, detail: string): Response {
  return new Response(
    JSON.stringify({ type: 'about:blank', title: 'Error', status, detail }),
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}

function makeClient(
  fetchFn: ReturnType<typeof vi.fn>,
  options: {
    token?: string | null;
    onUnauthorized?: (e: UnauthorizedError) => boolean | Promise<boolean>;
    onAuthenticationFailure?: (e: UnauthorizedError) => void;
  } = {},
) {
  return new ApiClient({
    baseUrl: BASE,
    getToken: () => options.token ?? null,
    fetchFn: fetchFn as unknown as typeof fetch,
    ...(options.onUnauthorized !== undefined
      ? { onUnauthorized: options.onUnauthorized }
      : {}),
    ...(options.onAuthenticationFailure !== undefined
      ? { onAuthenticationFailure: options.onAuthenticationFailure }
      : {}),
  });
}

function firstCall(fetchFn: ReturnType<typeof vi.fn>): [string, RequestInit] {
  const call = fetchFn.mock.calls[0];
  if (call === undefined) throw new Error('fetch was not called');
  return call as [string, RequestInit];
}

describe('ApiClient', () => {
  it('sends a bearer token and parses a successful JSON body', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({ items: [], nextCursor: null }),
    );
    const client = makeClient(fetchFn, { token: 'abc123' });

    const page = await client.listEvents();

    expect(page).toEqual({ items: [], nextCursor: null });
    const [url, init] = firstCall(fetchFn);
    expect(url).toBe(`${BASE}/v1/events`);
    const headers = init.headers as Headers;
    expect(headers.get('Authorization')).toBe('Bearer abc123');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
  });

  it('rejects a cross-origin API base before any request or token is sent', async () => {
    const fetchFn = vi.fn();
    const client = new ApiClient({
      baseUrl: 'https://api.example.invalid',
      getToken: () => 'abc123',
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    await expect(client.listEvents()).rejects.toBeInstanceOf(
      ConsoleConfigurationError,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('omits the Authorization header when signed out', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({ items: [], nextCursor: null }),
    );
    const client = makeClient(fetchFn, { token: null });

    await client.listEvents();

    const [, init] = firstCall(fetchFn);
    const headers = init.headers as Headers;
    expect(headers.get('Authorization')).toBeNull();
  });

  it('serializes defined query parameters and skips empty ones', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({ items: [], nextCursor: null }),
    );
    const client = makeClient(fetchFn);

    await client.listEvents({
      limit: 50,
      order: 'receivedAt.asc',
      category: 'AUTHENTICATION',
      producerId: '',
    });

    const [url] = firstCall(fetchFn);
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/v1/events');
    expect(parsed.searchParams.get('limit')).toBe('50');
    expect(parsed.searchParams.get('order')).toBe('receivedAt.asc');
    expect(parsed.searchParams.get('category')).toBe('AUTHENTICATION');
    expect(parsed.searchParams.has('producerId')).toBe(false);
    expect(parsed.searchParams.has('action')).toBe(false);
  });

  it('URL-encodes the event id path segment', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({ eventId: 'x' }),
    );
    const client = makeClient(fetchFn);

    await client.getEvent('a/b c');

    const [url] = firstCall(fetchFn);
    expect(url).toBe(`${BASE}/v1/events/a%2Fb%20c`);
  });

  it('maps 401 to UnauthorizedError and invokes the unauthorized handler', async () => {
    const onUnauthorized = vi.fn();
    const fetchFn = vi.fn().mockResolvedValue(
      problemResponse(401, 'Token expired'),
    );
    const client = makeClient(fetchFn, { onUnauthorized });

    await expect(client.listEvents()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized.mock.calls[0]?.[0]).toBeInstanceOf(UnauthorizedError);
  });

  it('retries exactly once when the unauthorized handler refreshed the session', async () => {
    const onUnauthorized = vi.fn().mockResolvedValue(true);
    const onAuthenticationFailure = vi.fn();
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(problemResponse(401, 'Expired'))
      .mockResolvedValueOnce(jsonResponse({ items: [], nextCursor: null }));
    const client = makeClient(fetchFn, { onUnauthorized, onAuthenticationFailure });

    await expect(client.listEvents()).resolves.toEqual({
      items: [],
      nextCursor: null,
    });

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onAuthenticationFailure).not.toHaveBeenCalled();
  });

  it('does not retry a 401 a second time and reports the failure', async () => {
    const onUnauthorized = vi.fn().mockResolvedValue(true);
    const onAuthenticationFailure = vi.fn();
    const fetchFn = vi.fn().mockResolvedValue(problemResponse(401, 'Expired'));
    const client = makeClient(fetchFn, { onUnauthorized, onAuthenticationFailure });

    await expect(client.listEvents()).rejects.toBeInstanceOf(UnauthorizedError);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onAuthenticationFailure).toHaveBeenCalledTimes(1);
  });

  it('does not retry when the unauthorized handler declines', async () => {
    const onUnauthorized = vi.fn().mockResolvedValue(false);
    const fetchFn = vi.fn().mockResolvedValue(problemResponse(401, 'Expired'));
    const client = makeClient(fetchFn, { onUnauthorized });

    await expect(client.listEvents()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('treats a throwing unauthorized handler as no retry', async () => {
    const onUnauthorized = vi.fn().mockRejectedValue(new Error('refresh failed'));
    const fetchFn = vi.fn().mockResolvedValue(problemResponse(401, 'Expired'));
    const client = makeClient(fetchFn, { onUnauthorized });

    await expect(client.listEvents()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('treats 403 as access-denied without sign-out or retry', async () => {
    const onUnauthorized = vi.fn().mockResolvedValue(true);
    const onAuthenticationFailure = vi.fn();
    const fetchFn = vi
      .fn()
      .mockResolvedValue(problemResponse(403, 'Missing audit.read role'));
    const client = makeClient(fetchFn, { onUnauthorized, onAuthenticationFailure });

    await expect(client.listEvents()).rejects.toBeInstanceOf(ForbiddenError);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(onAuthenticationFailure).not.toHaveBeenCalled();
  });

  it('maps 403 to ForbiddenError with problem detail', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      problemResponse(403, 'Missing audit.read role'),
    );
    const client = makeClient(fetchFn);

    const error = await client.listEvents().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).status).toBe(403);
    expect((error as ForbiddenError).problem?.detail).toBe('Missing audit.read role');
  });

  it('maps 404, 400 and 429 to their distinct error types', async () => {
    const cases: Array<[number, new () => ApiError]> = [
      [404, NotFoundError],
      [400, BadRequestError],
      [429, RateLimitedError],
    ];

    for (const [status, ErrorType] of cases) {
      const fetchFn = vi.fn().mockResolvedValue(problemResponse(status, 'nope'));
      const client = makeClient(fetchFn);
      const error = await client.listEvents().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ErrorType);
    }
  });

  it('parses a valid integer Retry-After into RateLimitedError', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'Too Many Requests',
          status: 429,
          detail: 'The request rate limit was exceeded.',
        }),
        {
          status: 429,
          headers: {
            'content-type': 'application/problem+json',
            'retry-after': '30',
          },
        },
      ),
    );
    const client = makeClient(fetchFn);

    const error = (await client.listEvents().catch((e: unknown) => e)) as RateLimitedError;

    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error.retryAfterSeconds).toBe(30);
    expect(error.message).toBe('The request rate limit was exceeded.');
    expect(error.message).not.toContain('30');
  });

  it('leaves retryAfterSeconds null when Retry-After is absent', async () => {
    const fetchFn = vi.fn().mockResolvedValue(problemResponse(429, 'Slow down'));
    const client = makeClient(fetchFn);

    const error = (await client.listEvents().catch((e: unknown) => e)) as RateLimitedError;

    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error.retryAfterSeconds).toBeNull();
  });

  it('leaves retryAfterSeconds null for an unusable Retry-After value', async () => {
    for (const header of ['later', '1.5', '-1', '', '999999999999999999999']) {
      const fetchFn = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: 429, detail: 'Slow down' }), {
          status: 429,
          headers: {
            'content-type': 'application/problem+json',
            'retry-after': header,
          },
        }),
      );
      const client = makeClient(fetchFn);
      const error = (await client
        .listEvents()
        .catch((e: unknown) => e)) as RateLimitedError;

      expect(error, header).toBeInstanceOf(RateLimitedError);
      expect(error.retryAfterSeconds, header).toBeNull();
    }
  });

  it('parses Retry-After delay-seconds strictly', () => {
    expect(parseRetryAfterSeconds(null)).toBeNull();
    expect(parseRetryAfterSeconds('0')).toBe(0);
    expect(parseRetryAfterSeconds('30')).toBe(30);
    expect(parseRetryAfterSeconds(' 30 ')).toBe(30);
    expect(parseRetryAfterSeconds('030')).toBeNull();
    expect(parseRetryAfterSeconds('1.5')).toBeNull();
    expect(parseRetryAfterSeconds('-1')).toBeNull();
    expect(parseRetryAfterSeconds('later')).toBeNull();
    expect(parseRetryAfterSeconds('')).toBeNull();
    expect(parseRetryAfterSeconds('999999999999999999999')).toBeNull();
  });

  it('maps 5xx to a generic server ApiError', async () => {
    const fetchFn = vi.fn().mockResolvedValue(problemResponse(503, 'Unavailable'));
    const client = makeClient(fetchFn);

    const error = await client.listEvents().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('server');
    expect((error as ApiError).status).toBe(503);
  });

  it('maps a network failure to NetworkError', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const client = makeClient(fetchFn);

    await expect(client.listEvents()).rejects.toBeInstanceOf(NetworkError);
  });

  it('rethrows AbortError unchanged', async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValue(new DOMException('Aborted', 'AbortError'));
    const client = makeClient(fetchFn);

    const error = await client.listEvents().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('AbortError');
  });

  it('tolerates non-JSON error bodies', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response('plain text', {
        status: 500,
        headers: { 'content-type': 'text/plain' },
      }),
    );
    const client = makeClient(fetchFn);

    const error = await client.listEvents().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).problem).toBeNull();
  });

  it('tolerates a missing content-type header', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 503 }));
    const client = makeClient(fetchFn);

    const error = await client.listEvents().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).problem).toBeNull();
  });

  it('tolerates a JSON body that is not an object', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response('null', {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const client = makeClient(fetchFn);

    const error = await client.listEvents().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect((error as UnauthorizedError).problem).toBeNull();
  });

  it('tolerates a JSON content type with an invalid body', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response('{not-json', {
        status: 400,
        headers: { 'content-type': 'application/problem+json' },
      }),
    );
    const client = makeClient(fetchFn);

    const error = await client.listEvents().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestError);
    expect((error as BadRequestError).problem).toBeNull();
  });

  it('defaults to the global fetch and no bearer token', async () => {
    const globalFetch = vi
      .fn()
      .mockResolvedValue(jsonResponse({ items: [], nextCursor: null }));
    vi.stubGlobal('fetch', globalFetch);

    const client = new ApiClient({ baseUrl: BASE });
    await client.listEvents();

    const [url, init] = firstCall(globalFetch);
    expect(url).toBe(`${BASE}/v1/events`);
    expect((init.headers as Headers).get('Authorization')).toBeNull();
  });

  it('encodes producer and batch path segments', async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      jsonResponse({ producerId: 'p', batchId: 'b', status: 'COMPLETE' }),
    );
    const client = makeClient(fetchFn);

    await client.getBatchResult('a/b', 'c d');

    const [url] = firstCall(fetchFn);
    expect(url).toBe(`${BASE}/v1/producers/a%2Fb/batches/c%20d`);
  });
});
