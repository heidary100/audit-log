import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { CanonicalPathMiddleware } from './canonical-path.middleware.js';

function response(): {
  response: Response;
  statusCode: number | undefined;
  body: string | undefined;
  ended: boolean;
  headers: Map<string, string>;
} {
  const result: {
    response: Response;
    statusCode: number | undefined;
    body: string | undefined;
    ended: boolean;
    headers: Map<string, string>;
  } = {
    response: {} as Response,
    statusCode: undefined,
    body: undefined,
    ended: false,
    headers: new Map(),
  };
  const fake = {
    set statusCode(value: number) {
      result.statusCode = value;
    },
    get statusCode(): number {
      return result.statusCode ?? 200;
    },
    setHeader(name: string, value: string) {
      result.headers.set(name.toLowerCase(), value);
    },
    removeHeader(name: string) {
      result.headers.delete(name.toLowerCase());
    },
    end(body: string) {
      result.body = body;
      result.ended = true;
    },
  } as Response;
  result.response = fake;
  return result;
}

describe('CanonicalPathMiddleware', () => {
  const middleware = new CanonicalPathMiddleware();

  it.each([
    '/',
    '/v1',
    '/v1/events',
    '/v1/events/7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c',
    '/v1/events/NOT-A-UUID',
    '/v1/producers/admin-console/batches/0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
    '/v1/producers/Admin-Console/batches/0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
    '/health/live',
    '/metrics',
    '/v1/events?producerId=Admin-Console',
    '/v1/events?x=%2F',
  ])('allows canonical path %s', (url) => {
    const next = vi.fn() as unknown as NextFunction;
    const fake = response();
    middleware.use({ originalUrl: url, url } as Request, fake.response, next);
    expect(next).toHaveBeenCalledOnce();
    expect(fake.statusCode).toBeUndefined();
    expect(fake.ended).toBe(false);
  });

  it.each([
    '/v1/events/',
    '/%56%31/events',
    '/v1/%65vents',
    '/v1/%2fevents',
    '/v1/%5cevents',
    '/v1/%252fevents',
    '/v1/%ZZ/events',
    '/v1//events',
    '//v1/events',
    '/v1\\events',
    '/v1/./events',
    '/v1/../v1/events',
  ])('rejects non-canonical path %s with 404 before routing', (url) => {
    const next = vi.fn() as unknown as NextFunction;
    const fake = response();
    middleware.use({ originalUrl: url, url } as Request, fake.response, next);
    expect(next).not.toHaveBeenCalled();
    expect(fake.statusCode).toBe(404);
    expect(fake.body).toBe('Not Found');
    expect(fake.ended).toBe(true);
    expect(fake.headers.get('cache-control')).toBe('no-store');
    expect(fake.headers.get('x-content-type-options')).toBe('nosniff');
    expect(fake.headers.get('referrer-policy')).toBe('no-referrer');
    expect(fake.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(fake.headers.has('etag')).toBe(false);
  });

  it('falls back to request.url when originalUrl is absent', () => {
    const next = vi.fn() as unknown as NextFunction;
    const fake = response();
    middleware.use({ url: '/v1/events/' } as Request, fake.response, next);
    expect(next).not.toHaveBeenCalled();
    expect(fake.statusCode).toBe(404);
  });

  it('treats a request without either URL as canonical', () => {
    const next = vi.fn() as unknown as NextFunction;
    const fake = response();
    middleware.use({} as Request, fake.response, next);
    expect(next).toHaveBeenCalledOnce();
    expect(fake.statusCode).toBeUndefined();
  });
});
