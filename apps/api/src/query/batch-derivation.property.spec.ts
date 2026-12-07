import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BATCH_INTEGRITY_CODES } from './batch-types.js';
import { deriveBatchResult, type BatchAggregateInput } from './batch-derivation.js';

const UUID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

const aggregateArbitrary = fc
  .record({
    observedCount: fc.integer({ min: 0, max: 20 }),
    failedCount: fc.integer({ min: 0, max: 20 }),
    distinctDeclaredTotals: fc.integer({ min: 0, max: 3 }),
    declaredTotal: fc.option(fc.integer({ min: 1, max: 20 }), { nil: null }),
    distinctSources: fc.integer({ min: 0, max: 3 }),
    storedDuplicateSequences: fc.integer({ min: 0, max: 3 }),
    storedOutOfRangeSequences: fc.integer({ min: 0, max: 3 }),
    newestWithinStaleWindow: fc.boolean(),
    rejectionDuplicate: fc.integer({ min: 0, max: 3 }),
    rejectionOutOfRange: fc.integer({ min: 0, max: 3 }),
    rejectionOther: fc.integer({ min: 0, max: 3 }),
  })
  .map(
    (raw): BatchAggregateInput => ({
      observedCount: raw.observedCount,
      succeededCount: raw.observedCount - Math.min(raw.failedCount, raw.observedCount),
      failedCount: Math.min(raw.failedCount, raw.observedCount),
      distinctDeclaredTotals: raw.distinctDeclaredTotals,
      declaredTotal: raw.declaredTotal,
      distinctSources: raw.distinctSources,
      storedDuplicateSequences: raw.storedDuplicateSequences,
      storedOutOfRangeSequences: raw.storedOutOfRangeSequences,
      newestWithinStaleWindow: raw.newestWithinStaleWindow,
      firstOccurredAt: null,
      lastOccurredAt: null,
      firstReceivedAt: null,
      lastReceivedAt: null,
      rejections: [
        ...(raw.rejectionDuplicate > 0
          ? [{ reason: 'DUPLICATE_BATCH_SEQUENCE', count: raw.rejectionDuplicate }]
          : []),
        ...(raw.rejectionOutOfRange > 0
          ? [{ reason: 'BATCH_SEQUENCE_OUT_OF_RANGE', count: raw.rejectionOutOfRange }]
          : []),
        ...(raw.rejectionOther > 0
          ? [{ reason: 'SCHEMA_VIOLATION', count: raw.rejectionOther }]
          : []),
      ],
    }),
  );

describe('batch derivation property invariants', () => {
  it('partitions observed counts by outcome', () => {
    fc.assert(
      fc.property(aggregateArbitrary, (aggregate) => {
        const result = deriveBatchResult('producer', UUID, aggregate);
        if (result === null) {
          return;
        }
        expect(result.succeededCount + result.failedCount).toBe(result.observedCount);
        expect(result.succeededCount).toBeGreaterThanOrEqual(0);
        expect(result.failedCount).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it('reports an overall outcome only for a COMPLETE batch', () => {
    fc.assert(
      fc.property(aggregateArbitrary, (aggregate) => {
        const result = deriveBatchResult('producer', UUID, aggregate);
        if (result === null) {
          return;
        }
        expect(result.overallOutcome !== null).toBe(result.status === 'COMPLETE');
      }),
    );
  });

  it('uses only known integrity codes and positive counts, and INTEGRITY_ERROR iff issues exist', () => {
    fc.assert(
      fc.property(aggregateArbitrary, (aggregate) => {
        const result = deriveBatchResult('producer', UUID, aggregate);
        if (result === null) {
          return;
        }
        expect(result.status === 'INTEGRITY_ERROR').toBe(result.integrityIssues.length > 0);
        for (const issue of result.integrityIssues) {
          expect(BATCH_INTEGRITY_CODES).toContain(issue.code);
          expect(issue.count).toBeGreaterThan(0);
        }
      }),
    );
  });

  it('applies the missing-count rules', () => {
    fc.assert(
      fc.property(aggregateArbitrary, (aggregate) => {
        const result = deriveBatchResult('producer', UUID, aggregate);
        if (result === null) {
          return;
        }
        if (result.declaredTotal === null || result.observedCount > result.declaredTotal) {
          expect(result.missingCount).toBeNull();
        } else {
          expect(result.missingCount).toBe(result.declaredTotal - result.observedCount);
        }
      }),
    );
  });
});
