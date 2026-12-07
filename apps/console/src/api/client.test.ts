import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from './client.js';
import {
  ApiError,
  BadRequestError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
} from './errors.js';

const BASE = 'http://api.test';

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
  options: { token?: string | null; onUnauthorized?: (e: UnauthorizedError) => void } = {},
) {
  return new ApiClient({
    baseUrl: BASE,
    getToken: () => options.token ?? null,
    fetchFn: fetchFn as unknown as typeof fetch,
    ...(options.onUnauthorized !== undefined
      ? { onUnauthorized: options.onUnauthorized }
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
});
