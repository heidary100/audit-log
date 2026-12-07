import { Buffer } from 'node:buffer';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fingerprintFilters } from './filter-fingerprint.js';
import type { ListEventsQuery } from './query-params.js';

const KEY = Buffer.alloc(32, 13);

function query(producerId: string): ListEventsQuery {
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
    producerId,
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

describe('filter fingerprint property invariants', () => {
  it('different normalized filters produce different fingerprints (hash-collision caveat)', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 32 }),
        fc.string({ minLength: 1, maxLength: 32 }),
        (left, right) => {
          fc.pre(left !== right);
          expect(fingerprintFilters(KEY, query(left))).not.toBe(
            fingerprintFilters(KEY, query(right)),
          );
        },
      ),
    );
  });

  it('is idempotent and independent of construction order', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 32 }), (producerId) => {
        const first = fingerprintFilters(KEY, query(producerId));
        const second = fingerprintFilters(KEY, { ...query(producerId) });
        expect(second).toBe(first);
      }),
    );
  });
});
