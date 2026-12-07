import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isAcknowledgeable } from './consumer.js';
import type { IngestOutcome } from './message-processor.js';

const outcomes: IngestOutcome[] = [
  {
    class: 'accepted',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    receivedAt: new Date('2026-12-07T00:00:00Z'),
  },
  { class: 'duplicate' },
  {
    class: 'rejected',
    reason: 'SCHEMA_VIOLATION',
    detail: [],
    disposition: 'stored',
  },
  { class: 'paused', cause: '08006' },
];

describe('consumer outcome totality', () => {
  it('acknowledges exactly the accepted, duplicate and committed-rejection classes', () => {
    fc.assert(
      fc.property(fc.constantFrom(...outcomes), (outcome) => {
        expect(isAcknowledgeable(outcome)).toBe(outcome.class !== 'paused');
      }),
    );
  });
});
