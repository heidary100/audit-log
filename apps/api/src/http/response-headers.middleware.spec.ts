import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { HSTS_VALUE, ResponseHeadersMiddleware } from './response-headers.middleware.js';

function middleware(hsts: boolean): ResponseHeadersMiddleware {
  return new ResponseHeadersMiddleware({
    get: () => hsts,
  } as unknown as ConfigService<AppEnv, true>);
}

function fakeRequest(overrides: Record<string, unknown> = {}): Request {
  return {
    path: '/v1/events',
    originalUrl: '/v1/events',
    secure: false,
    headers: {},
    app: { get: vi.fn(() => true), set: vi.fn() },
    ...overrides,
  } as unknown as Request;
}

function fakeResponse(): Response {
  return { setHeader: vi.fn(), send: vi.fn() } as unknown as Response;
}

describe('ResponseHeadersMiddleware', () => {
  it('adds the /v1 hardening headers and disables ETag', () => {
    const request = fakeRequest();
    const response = fakeResponse();
    const next = vi.fn() as NextFunction;
    middleware(false).use(request, response, next);

    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(response.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(response.setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer');
    (response.send as unknown as (body: string) => void)('body');
    expect(request.app.set).toHaveBeenNthCalledWith(1, 'etag', false);
    expect(request.app.set).toHaveBeenNthCalledWith(2, 'etag', true);
    expect(next).toHaveBeenCalledOnce();
  });

  it('does not add /v1 headers to operational paths', () => {
    const request = fakeRequest({ path: '/health/live', originalUrl: '/health/live' });
    const response = fakeResponse();
    middleware(false).use(request, response, vi.fn() as NextFunction);
    expect(response.setHeader).not.toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('falls back to originalUrl for the path check', () => {
    const request = fakeRequest({ path: undefined, originalUrl: '/v1/events' });
    const response = fakeResponse();
    middleware(false).use(request, response, vi.fn() as NextFunction);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });

  it('emits HSTS only for a direct secure request', () => {
    const secure = fakeResponse();
    middleware(true).use(fakeRequest({ secure: true }), secure, vi.fn() as NextFunction);
    expect(secure.setHeader).toHaveBeenCalledWith('Strict-Transport-Security', HSTS_VALUE);
  });

  it('does not trust client-supplied forwarding headers for HSTS', () => {
    const forwarded = fakeResponse();
    middleware(true).use(
      fakeRequest({ headers: { 'x-forwarded-proto': 'https' } }),
      forwarded,
      vi.fn() as NextFunction,
    );
    expect(forwarded.setHeader).not.toHaveBeenCalledWith(
      'Strict-Transport-Security',
      expect.anything(),
    );

    const arrayForwarded = fakeResponse();
    middleware(true).use(
      fakeRequest({ headers: { 'x-forwarded-proto': ['https'] } }),
      arrayForwarded,
      vi.fn() as NextFunction,
    );
    expect(arrayForwarded.setHeader).not.toHaveBeenCalledWith(
      'Strict-Transport-Security',
      expect.anything(),
    );
  });

  it('never emits HSTS over HTTP or when disabled', () => {
    const http = fakeResponse();
    middleware(true).use(fakeRequest(), http, vi.fn() as NextFunction);
    expect(http.setHeader).not.toHaveBeenCalledWith('Strict-Transport-Security', expect.anything());

    const disabled = fakeResponse();
    middleware(false).use(fakeRequest({ secure: true }), disabled, vi.fn() as NextFunction);
    expect(disabled.setHeader).not.toHaveBeenCalledWith(
      'Strict-Transport-Security',
      expect.anything(),
    );
  });
});
