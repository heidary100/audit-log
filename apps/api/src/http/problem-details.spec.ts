import { HttpException } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  ProblemDetailsException,
  badRequest,
  forbidden,
  internalError,
  isV1Path,
  methodNotAllowed,
  notFound,
  serviceUnavailable,
  titleForStatus,
  tooManyRequests,
  unauthorized,
} from './problem-details.js';
import { toProblem, V1ProblemFilter } from './problem.filter.js';

describe('problem-details factories', () => {
  it('builds each documented status with headers', () => {
    expect(badRequest('bad')).toMatchObject({ status: 400, title: 'Bad Request', detail: 'bad' });
    expect(unauthorized()).toMatchObject({
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer' },
    });
    expect(forbidden()).toMatchObject({ status: 403, title: 'Forbidden' });
    expect(notFound()).toMatchObject({ status: 404, title: 'Not Found' });
    expect(methodNotAllowed()).toMatchObject({
      status: 405,
      headers: { Allow: 'GET' },
    });
    expect(tooManyRequests(2.2)).toMatchObject({
      status: 429,
      headers: { 'Retry-After': '3' },
    });
    expect(tooManyRequests(-1)).toMatchObject({ headers: { 'Retry-After': '0' } });
    expect(serviceUnavailable('down')).toMatchObject({ status: 503, detail: 'down' });
    expect(internalError()).toMatchObject({ status: 500 });
    expect(titleForStatus(418)).toBe('Error');
  });

  it.each([
    ['/v1', true],
    ['/v1/', true],
    ['/v1/events', true],
    ['/v1/events?x=1', true],
    ['/V1/events', false],
    ['/V1/EVENTS', false],
    ['/health/live', false],
    ['/metrics', false],
    ['/v2/events', false],
    [undefined, false],
  ])('scopes %s to the v1 filter: %s', (path, expected) => {
    expect(isV1Path(path)).toBe(expected);
  });
});

describe('toProblem', () => {
  it('keeps a ProblemDetailsException detail and headers', () => {
    const mapped = toProblem(unauthorized());
    expect(mapped.document).toEqual({
      type: 'about:blank',
      title: 'Unauthorized',
      status: 401,
      detail: 'A valid bearer token is required.',
    });
    expect(mapped.headers).toEqual({ 'WWW-Authenticate': 'Bearer' });
  });

  it.each([
    [422, 400, 'Bad Request'],
    [400, 400, 'Bad Request'],
    [401, 401, 'Unauthorized'],
    [403, 403, 'Forbidden'],
    [404, 404, 'Not Found'],
    [500, 500, 'Internal Server Error'],
  ])('maps HttpException %s to %s', (input, status, title) => {
    const mapped = toProblem(new HttpException('secret detail', input));
    expect(mapped.document.status).toBe(status);
    expect(mapped.document.title).toBe(title);
    expect(mapped.document.detail).not.toContain('secret detail');
    expect(mapped.headers).toEqual(
      status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {},
    );
  });

  it('maps 405, 429 and 503 with fixed headers/details', () => {
    expect(toProblem(new HttpException('x', 405))).toMatchObject({
      document: { status: 405, title: 'Method Not Allowed' },
      headers: { Allow: 'GET' },
    });
    expect(toProblem(new HttpException('x', 429))).toMatchObject({
      document: { status: 429, title: 'Too Many Requests' },
      headers: { 'Retry-After': '0' },
    });
    expect(toProblem(new HttpException('x', 503))).toMatchObject({
      document: { status: 503, detail: 'A required dependency is unavailable.' },
    });
  });

  it('sanitizes unexpected exceptions as 500', () => {
    const mapped = toProblem(new Error('database password leaked'));
    expect(mapped.document).toMatchObject({ status: 500 });
    expect(JSON.stringify(mapped.document)).not.toContain('password');
  });
});

function fakeHost(
  path: string,
  originalUrl?: string,
): {
  host: ArgumentsHost;
  response: {
    status: ReturnType<typeof vi.fn>;
    setHeader: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  };
  adapter: { reply: ReturnType<typeof vi.fn>; isHeadersSent: () => boolean; end: ReturnType<typeof vi.fn> };
} {
  const response = {
    status: vi.fn(),
    setHeader: vi.fn(),
    json: vi.fn(),
    send: vi.fn(),
  };
  const adapter = { reply: vi.fn(), isHeadersSent: () => false, end: vi.fn() };
  const request = {
    path,
    originalUrl,
    app: { get: vi.fn(() => true), set: vi.fn() },
  };
  return {
    host: {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
      getArgByIndex: (index: number) => (index === 1 ? response : request),
    } as unknown as ArgumentsHost,
    response,
    adapter,
  };
}

describe('V1ProblemFilter', () => {
  function filterFor(adapter: ReturnType<typeof fakeHost>['adapter']): V1ProblemFilter {
    const adapterHost = new HttpAdapterHost();
    adapterHost.httpAdapter = adapter as unknown as HttpAdapterHost['httpAdapter'];
    return new V1ProblemFilter(adapterHost);
  }

  it('writes problem+json for a /v1 request', () => {
    const { host, response, adapter } = fakeHost('/v1/events');
    filterFor(adapter).catch(new ProblemDetailsException(400, { detail: 'bad input' }), host);
    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'application/problem+json');
    expect(response.json).toHaveBeenCalledWith({
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      detail: 'bad input',
    });
    expect(adapter.reply).not.toHaveBeenCalled();
  });

  it('delegates unversioned paths to the Nest base filter with API headers', () => {
    const { host, response, adapter } = fakeHost('/health/live');
    filterFor(adapter).catch(new HttpException('safe', 404), host);
    expect(adapter.reply).toHaveBeenCalledWith(
      expect.anything(),
      { statusCode: 404, message: 'safe' },
      404,
    );
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(response.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(response.setHeader).toHaveBeenCalledWith('Referrer-Policy', 'no-referrer');
  });

  it('falls back to originalUrl when Express exposes no path', () => {
    const { host, response, adapter } = fakeHost(undefined as unknown as string, '/v1/events');
    filterFor(adapter).catch(new ProblemDetailsException(400, { detail: 'bad' }), host);
    expect(response.status).toHaveBeenCalledWith(400);
  });
});
