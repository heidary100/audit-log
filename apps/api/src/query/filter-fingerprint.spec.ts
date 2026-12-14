import { strict as assert } from 'node:assert';
import { describe, expect, it } from 'vitest';
import {
  CURSOR_FILTER_DOMAIN,
  CURSOR_SIGNATURE_DOMAIN,
  canonicalFilterRepresentation,
  fingerprintFilters,
  normalizedQueryFilters,
} from './filter-fingerprint.js';
import type { ListEventsQuery } from './query-params.js';

const KEY = Buffer.alloc(32, 1);
const OTHER = Buffer.alloc(32, 2);

export function query(overrides: Partial<ListEventsQuery> = {}): ListEventsQuery {
  return {
    order: 'occurredAt.desc',
    limit: 50,
    cursor: undefined,
    from: undefined,
    to: undefined,
    receivedFrom: undefined,
    receivedTo: undefined,
    category: undefined,
    action: undefined,
    outcome: undefined,
    producerId: undefined,
    sourceProduct: undefined,
    sourceEnvironment: undefined,
    actorType: undefined,
    actorId: undefined,
    entityType: undefined,
    entityId: undefined,
    batchId: undefined,
    requestId: undefined,
    correlationId: undefined,
    ...overrides,
  };
}

describe('normalizedQueryFilters', () => {
  it('omits absent values and includes ordering', () => {
    assert.deepEqual({ ...normalizedQueryFilters(query()) }, { order: 'occurredAt.desc' });
  });

  it('normalizes key order canonically', () => {
    const first = canonicalFilterRepresentation(
      query({ from: '2026-01-01T00:00:00.000000Z', action: 'UPDATE' }),
    );
    const second = canonicalFilterRepresentation(
      query({ action: 'UPDATE', from: '2026-01-01T00:00:00.000000Z' }),
    );
    expect(first).toBe(second);
    expect(first.indexOf('"action"')).toBeLessThan(first.indexOf('"from"'));
  });
});

describe('fingerprintFilters', () => {
  it('is stable and idempotent for the same query and key', () => {
    const first = fingerprintFilters(KEY, query({ category: 'ENTITY' }));
    expect(fingerprintFilters(KEY, query({ category: 'ENTITY' }))).toBe(first);
  });

  it('uses distinct domain-separated key usage', () => {
    expect(CURSOR_FILTER_DOMAIN).not.toBe(CURSOR_SIGNATURE_DOMAIN);
    expect(fingerprintFilters(KEY, query())).not.toBe(fingerprintFilters(OTHER, query()));
  });

  it.each([
    ['order', { order: 'receivedAt.asc' as const }],
    ['from', { from: '2026-01-01T00:00:00.000000Z' }],
    ['to', { to: '2026-01-01T00:00:00.000000Z' }],
    ['receivedFrom', { receivedFrom: '2026-01-01T00:00:00.000000Z' }],
    ['receivedTo', { receivedTo: '2026-01-01T00:00:00.000000Z' }],
    ['category', { category: 'ENTITY' }],
    ['action', { action: 'UPDATE' }],
    ['outcome', { outcome: 'SUCCESS' }],
    ['producerId', { producerId: 'admin-console' }],
    ['sourceProduct', { sourceProduct: 'admin-console' }],
    ['sourceEnvironment', { sourceEnvironment: 'production' }],
    ['actorType', { actorType: 'USER' }],
    ['actorId', { actorId: 'user-1' }],
    ['entityType', { entityType: 'user' }],
    ['entityId', { entityId: '1' }],
    ['batchId', { batchId: '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c' }],
    ['requestId', { requestId: 'req-1' }],
    ['correlationId', { correlationId: 'corr-1' }],
  ])('changes when %s changes', (_label, override) => {
    expect(fingerprintFilters(KEY, query(override))).not.toBe(fingerprintFilters(KEY, query()));
  });

  it('ignores limit and cursor because they are not filters', () => {
    expect(fingerprintFilters(KEY, query({ limit: 200, cursor: 'abc' }))).toBe(
      fingerprintFilters(KEY, query()),
    );
  });

  it('does not expose filter values in the opaque fingerprint', () => {
    const fingerprint = fingerprintFilters(KEY, query({ producerId: 'secret-producer' }));
    expect(fingerprint).not.toContain('secret-producer');
  });

  it('binds allowedProducerIds canonically when scoped', () => {
    const scopeA = fingerprintFilters(KEY, query(), ['pilot-b', 'pilot-a']);
    const scopeAReordered = fingerprintFilters(KEY, query(), ['pilot-a', 'pilot-b']);
    const scopeB = fingerprintFilters(KEY, query(), ['pilot-b']);
    const unscoped = fingerprintFilters(KEY, query());
    expect(scopeA).toBe(scopeAReordered);
    expect(scopeA).not.toBe(scopeB);
    expect(scopeA).not.toBe(unscoped);
  });
});
