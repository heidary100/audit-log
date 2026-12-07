import { Buffer } from 'node:buffer';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateCursorKeyConfig } from '../config/cursor-key.js';
import { CursorCodec } from './cursor.js';
import type { ListEventsQuery } from './query-params.js';

const KEYS = validateCursorKeyConfig({
  activeKey: Buffer.alloc(32, 4).toString('base64'),
  activeKeyId: 'property-key',
});
const TS = '2026-12-05T09:41:00.123456Z';
const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';

function baseQuery(): ListEventsQuery {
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
  };
}

const filterArbitrary = fc.record({
  order: fc.constantFrom('occurredAt.desc' as const, 'receivedAt.asc' as const),
  producerId: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
  actorId: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
  requestId: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
  category: fc.option(fc.constantFrom('ENTITY' as const, 'AUTHENTICATION' as const), {
    nil: undefined,
  }),
});

describe('cursor property invariants', () => {
  it('round-trips any normalized filter set', () => {
    const clock = { now: () => 1_700_000_000_000 };
    const cursor = new CursorCodec({ keys: KEYS, ttlSeconds: 900, clock });
    fc.assert(
      fc.property(filterArbitrary, (filters) => {
        const query = { ...baseQuery(), ...filters };
        const encoded = cursor.issue(query, TS, UUID);
        expect(cursor.verify(encoded, query)).toEqual({ eventId: UUID, sortTimestamp: TS });
      }),
    );
  });

  it('rejects a cursor rebound to a different filter or ordering', () => {
    const clock = { now: () => 1_700_000_000_000 };
    const cursor = new CursorCodec({ keys: KEYS, ttlSeconds: 900, clock });
    fc.assert(
      fc.property(
        filterArbitrary,
        fc.string({ minLength: 1, maxLength: 20 }),
        (filters, otherProducer) => {
          const query = { ...baseQuery(), ...filters };
          const encoded = cursor.issue(query, TS, UUID);
          const rebound = { ...query, producerId: otherProducer };
          if (rebound.producerId === query.producerId) {
            return;
          }
          expect(() => cursor.verify(encoded, rebound)).toThrow();
        },
      ),
    );
  });
});
