import type {
  BatchIntegrityCode,
  BatchIntegrityIssue,
  BatchOutcome,
  BatchResult,
  BatchStatus,
} from './batch-types.js';

export interface BatchRejectionCount {
  readonly reason: string;
  readonly count: number;
}

export interface BatchAggregate {
  readonly observedCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly distinctDeclaredTotals: number;
  readonly declaredTotal: number | null;
  readonly distinctSources: number;
  readonly storedDuplicateSequences: number;
  readonly storedOutOfRangeSequences: number;
  readonly newestWithinStaleWindow: boolean;
  readonly firstOccurredAt: string | null;
  readonly lastOccurredAt: string | null;
  readonly firstReceivedAt: string | null;
  readonly lastReceivedAt: string | null;
  readonly rejections: readonly BatchRejectionCount[];
}

export interface BatchAggregateInput extends Omit<BatchAggregate, 'rejections'> {
  readonly rejections: readonly BatchRejectionCount[];
}

function rejectionCount(aggregate: BatchAggregate, reason: string): number {
  return aggregate.rejections
    .filter((entry) => entry.reason === reason)
    .reduce((total, entry) => total + entry.count, 0);
}

function otherRejectionCount(aggregate: BatchAggregate): number {
  return aggregate.rejections
    .filter(
      (entry) =>
        entry.reason !== 'DUPLICATE_BATCH_SEQUENCE' &&
        entry.reason !== 'BATCH_SEQUENCE_OUT_OF_RANGE',
    )
    .reduce((total, entry) => total + entry.count, 0);
}

function issuesFor(aggregate: BatchAggregate): BatchIntegrityIssue[] {
  const issues: BatchIntegrityIssue[] = [];
  const add = (code: BatchIntegrityCode, count: number): void => {
    if (count > 0) {
      issues.push({ code, count });
    }
  };

  if (aggregate.distinctDeclaredTotals > 1) {
    add('INCONSISTENT_DECLARED_TOTAL', aggregate.distinctDeclaredTotals);
  }
  if (aggregate.distinctSources > 1) {
    add('INCONSISTENT_SOURCE', aggregate.distinctSources);
  }
  if (
    aggregate.declaredTotal !== null &&
    aggregate.observedCount > aggregate.declaredTotal
  ) {
    add('OBSERVED_EXCEEDS_DECLARED', aggregate.observedCount - aggregate.declaredTotal);
  }
  add(
    'DUPLICATE_SEQUENCE',
    rejectionCount(aggregate, 'DUPLICATE_BATCH_SEQUENCE') +
      aggregate.storedDuplicateSequences,
  );
  add(
    'SEQUENCE_OUT_OF_RANGE',
    rejectionCount(aggregate, 'BATCH_SEQUENCE_OUT_OF_RANGE') +
      aggregate.storedOutOfRangeSequences,
  );
  add('REJECTED_ITEMS', otherRejectionCount(aggregate));

  return issues;
}

function missingCount(
  declaredTotal: number | null,
  observedCount: number,
): number | null {
  if (declaredTotal === null || observedCount > declaredTotal) {
    return null;
  }
  return declaredTotal - observedCount;
}

function outcomeFor(aggregate: BatchAggregate): BatchOutcome {
  if (aggregate.failedCount === 0) {
    return 'SUCCESS';
  }
  if (aggregate.succeededCount === 0) {
    return 'FAILURE';
  }
  return 'PARTIAL';
}

/**
 * Pure `docs/data-model.md` §4 derivation. Returns null when neither stored
 * items nor attributed rejections exist (the service maps that to 404).
 * Any integrity issue wins over completeness/status; issue order is fixed.
 */
export function deriveBatchResult(
  producerId: string,
  batchId: string,
  aggregate: BatchAggregateInput,
): BatchResult | null {
  if (aggregate.observedCount === 0 && aggregate.rejections.length === 0) {
    return null;
  }

  const declaredTotal =
    aggregate.distinctDeclaredTotals === 1 ? aggregate.declaredTotal : null;
  const normalized: BatchAggregate = { ...aggregate, declaredTotal };
  const issues = issuesFor(normalized);

  const base = {
    producerId,
    batchId,
    declaredTotal,
    observedCount: aggregate.observedCount,
    succeededCount: aggregate.succeededCount,
    failedCount: aggregate.failedCount,
    firstOccurredAt: aggregate.firstOccurredAt,
    lastOccurredAt: aggregate.lastOccurredAt,
    firstReceivedAt: aggregate.firstReceivedAt,
    lastReceivedAt: aggregate.lastReceivedAt,
  };

  if (issues.length > 0) {
    return {
      ...base,
      status: 'INTEGRITY_ERROR',
      missingCount: missingCount(declaredTotal, aggregate.observedCount),
      overallOutcome: null,
      integrityIssues: issues,
    };
  }

  if (declaredTotal !== null && aggregate.observedCount === declaredTotal) {
    return {
      ...base,
      status: 'COMPLETE',
      missingCount: 0,
      overallOutcome: outcomeFor(aggregate),
      integrityIssues: [],
    };
  }

  if (declaredTotal !== null && aggregate.observedCount < declaredTotal) {
    const status: BatchStatus = aggregate.newestWithinStaleWindow
      ? 'IN_PROGRESS'
      : 'INCOMPLETE';
    return {
      ...base,
      status,
      missingCount: declaredTotal - aggregate.observedCount,
      overallOutcome: null,
      integrityIssues: [],
    };
  }

  // Defensive fallback for data that should be impossible after the M3 batch
  // field check: items meant to be batch items without a declared total are
  // reported as an integrity error rather than an incomplete batch.
  return {
    ...base,
    status: 'INTEGRITY_ERROR',
    missingCount: null,
    overallOutcome: null,
    integrityIssues: [{ code: 'INCONSISTENT_DECLARED_TOTAL', count: 1 }],
  };
}
