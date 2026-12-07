import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { ProblemDetailsException } from './problem-details.js';
import { V1CatchAllController } from './v1-catch-all.controller.js';

function request(method: string, path: string): Request {
  return { method, path } as Request;
}

function thrown(action: () => unknown): ProblemDetailsException {
  try {
    action();
    expect.unreachable('expected a problem-details error');
  } catch (error) {
    expect(error).toBeInstanceOf(ProblemDetailsException);
    return error as ProblemDetailsException;
  }
}

describe('V1CatchAllController', () => {
  const controller = new V1CatchAllController();

  it('returns 404 for GET /v1', () => {
    expect(thrown(() => controller.root(request('GET', '/v1'))).status).toBe(404);
  });

  it('returns 404 for an authenticated unknown path', () => {
    expect(thrown(() => controller.unknown(request('GET', '/v1/unknown'))).status).toBe(404);
  });

  it('returns 404 for GET on a known path that a concrete controller will handle', () => {
    expect(thrown(() => controller.unknown(request('GET', '/v1/events'))).status).toBe(404);
  });

  it('returns 405 for a non-GET method on a known path', () => {
    const error = thrown(() => controller.unknown(request('POST', '/v1/events')));
    expect(error.status).toBe(405);
    expect(error.headers).toEqual({ Allow: 'GET' });
  });

  it('returns 404 for a non-GET method on an unknown path', () => {
    expect(thrown(() => controller.unknown(request('POST', '/v1/unknown'))).status).toBe(404);
  });
});
