import { describe, expect, it } from 'vitest';
import {
  isValidLimit,
  serializeListEventsQuery,
} from './query.js';
import type { ListEventsParams } from './types.js';

const ALL_PARAMETERS: ListEventsParams = {
  order: 'receivedAt.asc',
  from: '2026-01-02T03:04:05Z',
  to: '2026-01-02T03:04:06Z',
  receivedFrom: '2026-01-02T03:04:07Z',
  receivedTo: '2026-01-02T03:04:08Z',
  category: 'AUTHENTICATION',
  action: 'LOGIN',
  outcome: 'FAILURE',
  producerId: 'admin-console',
  sourceProduct: 'admin-console',
  sourceEnvironment: 'development',
  actorType: 'UNRESOLVED',
  actorId: 'actor-1',
  entityType: 'user',
  entityId: 'entity-1',
  batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
  requestId: 'request-1',
  correlationId: 'correlation-1',
  limit: 200,
  cursor: 'opaque.cursor-123',
};

describe('serializeListEventsQuery', () => {
  it('emits all 20 canonical parameters in contract order', () => {
    expect(serializeListEventsQuery(ALL_PARAMETERS)).toBe(
      '?order=receivedAt.asc&from=2026-01-02T03%3A04%3A05Z&to=2026-01-02T03%3A04%3A06Z' +
        '&receivedFrom=2026-01-02T03%3A04%3A07Z&receivedTo=2026-01-02T03%3A04%3A08Z' +
        '&category=AUTHENTICATION&action=LOGIN&outcome=FAILURE&producerId=admin-console' +
        '&sourceProduct=admin-console&sourceEnvironment=development&actorType=UNRESOLVED' +
        '&actorId=actor-1&entityType=user&entityId=entity-1' +
        '&batchId=0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a' +
        '&requestId=request-1&correlationId=correlation-1&limit=200' +
        '&cursor=opaque.cursor-123',
    );
  });

  it('passes the opaque cursor through unchanged', () => {
    const cursor = 'v1.opaque/base64+payload==';
    const serialized = serializeListEventsQuery({ cursor });

    expect(new URLSearchParams(serialized).get('cursor')).toBe(cursor);
  });

  it('omits empty values, undefined values and unknown keys', () => {
    const params = {
      order: 'occurredAt.desc',
      producerId: '',
      actorId: '',
      category: '',
      limit: 50,
      cursor: '',
      actorIdentifier: 'j.doe',
    } as unknown as ListEventsParams;

    expect(serializeListEventsQuery(params)).toBe('?order=occurredAt.desc&limit=50');
    expect(serializeListEventsQuery()).toBe('');
    expect(serializeListEventsQuery({})).toBe('');
  });

  it('serializes a supplied zero limit without inventing a default', () => {
    expect(serializeListEventsQuery({ limit: 0 })).toBe('?limit=0');
  });
});

describe('isValidLimit', () => {
  it('accepts only integers in the canonical 1-200 range', () => {
    expect(isValidLimit(1)).toBe(true);
    expect(isValidLimit(50)).toBe(true);
    expect(isValidLimit(200)).toBe(true);
    expect(isValidLimit(201)).toBe(false);
    expect(isValidLimit(0)).toBe(false);
    expect(isValidLimit(1.5)).toBe(false);
    expect(isValidLimit(Number.NaN)).toBe(false);
  });
});
