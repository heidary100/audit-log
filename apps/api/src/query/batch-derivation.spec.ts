import { describe, expect, it } from 'vitest';
import { deriveBatchResult, type BatchAggregateInput } from './batch-derivation.js';

const UUID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';
const PRODUCER = 'admin-console';

function aggregate(overrides: Partial<BatchAggregateInput> = {}): BatchAggregateInput {
  return {
    observedCount: 2,
    succeededCount: 2,
    failedCount: 0,
    distinctDeclaredTotals: 1,
    declaredTotal: 3,
    distinctSources: 1,
    storedDuplicateSequences: 0,
    storedOutOfRangeSequences: 0,
    newestWithinStaleWindow: true,
    firstOccurredAt: '2026-12-05T09:50:00.000000Z',
    lastOccurredAt: '2026-12-05T09:50:01.000000Z',
    firstReceivedAt: '2026-12-05T09:50:00.100000Z',
    lastReceivedAt: '2026-12-05T09:50:01.100000Z',
    rejections: [],
    ...overrides,
  };
}

describe('deriveBatchResult status/outcome', () => {
  it('returns null when there are no items and no attributed rejections', () => {
    expect(
      deriveBatchResult(
        PRODUCER,
        UUID,
        aggregate({ observedCount: 0, succeededCount: 0, failedCount: 0, declaredTotal: null, distinctDeclaredTotals: 0, distinctSources: 0 }),
      ),
    ).toBeNull();
  });

  it.each([
    ['SUCCESS', { succeededCount: 3, failedCount: 0 }],
    ['FAILURE', { succeededCount: 0, failedCount: 3 }],
    ['PARTIAL', { succeededCount: 2, failedCount: 1 }],
  ] as const)('reports COMPLETE/%s when all items are observed', (outcome, counts) => {
    expect(
      deriveBatchResult(
        PRODUCER,
        UUID,
        aggregate({ observedCount: 3, declaredTotal: 3, ...counts }),
      ),
    ).toMatchObject({
      status: 'COMPLETE',
      declaredTotal: 3,
      missingCount: 0,
      overallOutcome: outcome,
      integrityIssues: [],
    });
  });

  it('reports IN_PROGRESS while the newest item is inside the stale window', () => {
    expect(deriveBatchResult(PRODUCER, UUID, aggregate())).toMatchObject({
      status: 'IN_PROGRESS',
      overallOutcome: null,
      missingCount: 1,
    });
  });

  it('reports INCOMPLETE after the stale window', () => {
    expect(
      deriveBatchResult(PRODUCER, UUID, aggregate({ newestWithinStaleWindow: false })),
    ).toMatchObject({ status: 'INCOMPLETE', overallOutcome: null, missingCount: 1 });
  });

  it('reports the defensive no-declared-total case as an integrity error', () => {
    expect(
      deriveBatchResult(
        PRODUCER,
        UUID,
        aggregate({ declaredTotal: null, distinctDeclaredTotals: 0 }),
      ),
    ).toMatchObject({
      status: 'INTEGRITY_ERROR',
      missingCount: null,
      overallOutcome: null,
      integrityIssues: [{ code: 'INCONSISTENT_DECLARED_TOTAL', count: 1 }],
    });
    expect(
      deriveBatchResult(
        PRODUCER,
        UUID,
        aggregate({
          declaredTotal: null,
          distinctDeclaredTotals: 0,
          newestWithinStaleWindow: false,
        }),
      ),
    ).toMatchObject({
      status: 'INTEGRITY_ERROR',
      integrityIssues: [{ code: 'INCONSISTENT_DECLARED_TOTAL', count: 1 }],
    });
  });
});

describe('deriveBatchResult integrity issues', () => {
  it('reports every applicable issue in fixed order with counts', () => {
    const result = deriveBatchResult(
      PRODUCER,
      UUID,
      aggregate({
        observedCount: 4,
        succeededCount: 4,
        failedCount: 0,
        distinctDeclaredTotals: 2,
        declaredTotal: null,
        distinctSources: 2,
        storedDuplicateSequences: 1,
        storedOutOfRangeSequences: 2,
        rejections: [
          { reason: 'DUPLICATE_BATCH_SEQUENCE', count: 1 },
          { reason: 'BATCH_SEQUENCE_OUT_OF_RANGE', count: 3 },
          { reason: 'SCHEMA_VIOLATION', count: 2 },
          { reason: 'UNRECOGNIZED_NEW_REASON', count: 1 },
        ],
      }),
    );
    expect(result).toMatchObject({
      status: 'INTEGRITY_ERROR',
      declaredTotal: null,
      overallOutcome: null,
      integrityIssues: [
        { code: 'INCONSISTENT_DECLARED_TOTAL', count: 2 },
        { code: 'INCONSISTENT_SOURCE', count: 2 },
        { code: 'DUPLICATE_SEQUENCE', count: 2 },
        { code: 'SEQUENCE_OUT_OF_RANGE', count: 5 },
        { code: 'REJECTED_ITEMS', count: 3 },
      ],
    });
  });

  it('reports OBSERVED_EXCEEDS_DECLARED with the excess count', () => {
    expect(
      deriveBatchResult(
        PRODUCER,
        UUID,
        aggregate({ observedCount: 5, succeededCount: 5, declaredTotal: 3 }),
      ),
    ).toMatchObject({
      status: 'INTEGRITY_ERROR',
      declaredTotal: 3,
      missingCount: null,
      integrityIssues: [{ code: 'OBSERVED_EXCEEDS_DECLARED', count: 2 }],
    });
  });

  it('includes attributed rejections with only rejections (no items)', () => {
    expect(
      deriveBatchResult(
        PRODUCER,
        UUID,
        aggregate({
          observedCount: 0,
          succeededCount: 0,
          failedCount: 0,
          declaredTotal: null,
          distinctDeclaredTotals: 0,
          distinctSources: 0,
          firstOccurredAt: null,
          lastOccurredAt: null,
          firstReceivedAt: null,
          lastReceivedAt: null,
          rejections: [{ reason: 'BATCH_SEQUENCE_OUT_OF_RANGE', count: 1 }],
        }),
      ),
    ).toMatchObject({
      status: 'INTEGRITY_ERROR',
      observedCount: 0,
      declaredTotal: null,
      missingCount: null,
      overallOutcome: null,
      firstOccurredAt: null,
      lastOccurredAt: null,
      firstReceivedAt: null,
      lastReceivedAt: null,
      integrityIssues: [{ code: 'SEQUENCE_OUT_OF_RANGE', count: 1 }],
    });
  });

  it('never includes a non-positive issue count', () => {
    const result = deriveBatchResult(PRODUCER, UUID, aggregate());
    expect(result?.integrityIssues).toEqual([]);
  });

  it('computes missingCount for an integrity error when the declared total is known and not exceeded', () => {
    expect(
      deriveBatchResult(
        PRODUCER,
        UUID,
        aggregate({ observedCount: 2, declaredTotal: 4, distinctSources: 2 }),
      ),
    ).toMatchObject({ status: 'INTEGRITY_ERROR', missingCount: 2 });
  });
});
