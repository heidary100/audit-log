import { describe, expect, it } from 'vitest';
import {
  V1_ROUTE_PREFIX,
  V1_ROOT_PATH,
  isKnownV1GetPath,
  normalizePathname,
} from './route-conventions.js';

describe('route conventions', () => {
  it('uses an explicit v1 prefix and unversioned operational paths', () => {
    expect(V1_ROUTE_PREFIX).toBe('v1');
    expect(V1_ROOT_PATH).toBe('/v1');
  });

  it.each([
    '/v1/events',
    '/v1/events/7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c',
    '/v1/producers/admin-console/batches/0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
  ])('recognizes the canonical GET path %s', (path) => {
    expect(isKnownV1GetPath(path)).toBe(true);
  });

  it.each([
    '/v1',
    '/v1/',
    '/v1/unknown',
    '/v1/events/not-a-uuid',
    '/v1/producers/Admin/batches/x',
    '/health/live',
  ])('rejects the non-canonical GET path %s', (path) => {
    expect(isKnownV1GetPath(path)).toBe(false);
  });

  it('normalizes query strings and a single trailing slash', () => {
    expect(normalizePathname('/v1/events/?x=1')).toBe('/v1/events');
    expect(normalizePathname('/v1/events')).toBe('/v1/events');
    expect(normalizePathname('/')).toBe('/');
    expect(normalizePathname(undefined)).toBe('');
  });
});
