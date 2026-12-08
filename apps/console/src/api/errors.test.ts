import { describe, expect, it } from 'vitest';
import {
  ApiError,
  BadRequestError,
  ForbiddenError,
  isApiError,
  NetworkError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
} from './errors.js';

describe('API error types', () => {
  it('keeps the base error fields and default nullable values', () => {
    const error = new ApiError({ kind: 'server', message: 'Unexpected' });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ApiError');
    expect(error.kind).toBe('server');
    expect(error.status).toBeNull();
    expect(error.problem).toBeNull();
    expect(error.message).toBe('Unexpected');
  });

  it('uses a problem detail when present and sanitized fallbacks otherwise', () => {
    const detail = { title: 'Error', status: 400, detail: 'Sanitized detail.' };
    const cases: ReadonlyArray<
      readonly [
        ApiError,
        ApiError,
        string,
        string,
        number,
      ]
    > = [
      [
        new UnauthorizedError(detail),
        new UnauthorizedError(),
        'Sanitized detail.',
        'Your session has expired. Please sign in again.',
        401,
      ],
      [
        new ForbiddenError(detail),
        new ForbiddenError(),
        'Sanitized detail.',
        'Your account does not have the audit-read permission required for this resource.',
        403,
      ],
      [
        new NotFoundError(detail),
        new NotFoundError(),
        'Sanitized detail.',
        'The requested audit record was not found.',
        404,
      ],
      [
        new BadRequestError(detail),
        new BadRequestError(),
        'Sanitized detail.',
        'The request was rejected as invalid.',
        400,
      ],
      [
        new RateLimitedError(detail, 30),
        new RateLimitedError(),
        'Sanitized detail.',
        'Too many requests. Please try again shortly.',
        429,
      ],
    ];

    for (const [withDetail, withoutDetail, expected, fallback, status] of cases) {
      expect(withDetail.message).toBe(expected);
      expect(withoutDetail.message).toBe(fallback);
      expect(withDetail.status).toBe(status);
      expect(withDetail.problem).toEqual(detail);
      expect(withoutDetail.problem).toBeNull();
    }

    expect(new RateLimitedError(detail, 30).retryAfterSeconds).toBe(30);
    expect(new RateLimitedError().retryAfterSeconds).toBeNull();
  });

  it('maps a network failure to the network kind', () => {
    expect(new NetworkError().message).toBe('Could not reach the audit API.');
    expect(new NetworkError('Custom').message).toBe('Custom');
    expect(new NetworkError().kind).toBe('network');
    expect(new NetworkError().status).toBeNull();
  });

  it('recognizes only ApiError instances', () => {
    expect(isApiError(new ApiError({ kind: 'server', message: 'x' }))).toBe(true);
    expect(isApiError(new Error('plain'))).toBe(false);
    expect(isApiError(null)).toBe(false);
  });
});
