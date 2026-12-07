export const BATCH_STATUSES = [
  'IN_PROGRESS',
  'INCOMPLETE',
  'COMPLETE',
  'INTEGRITY_ERROR',
] as const;

export type BatchStatus = (typeof BATCH_STATUSES)[number];

export const BATCH_OUTCOMES = ['SUCCESS', 'PARTIAL', 'FAILURE'] as const;

export type BatchOutcome = (typeof BATCH_OUTCOMES)[number];

export const BATCH_INTEGRITY_CODES = [
  'INCONSISTENT_DECLARED_TOTAL',
  'INCONSISTENT_SOURCE',
  'OBSERVED_EXCEEDS_DECLARED',
  'DUPLICATE_SEQUENCE',
  'SEQUENCE_OUT_OF_RANGE',
  'REJECTED_ITEMS',
] as const;

export type BatchIntegrityCode = (typeof BATCH_INTEGRITY_CODES)[number];

export interface BatchIntegrityIssue {
  readonly code: BatchIntegrityCode;
  readonly count: number;
}

/** Canonical `BatchResult` response shape; `detail` is omitted in M3. */
export interface BatchResult {
  readonly producerId: string;
  readonly batchId: string;
  readonly status: BatchStatus;
  readonly declaredTotal: number | null;
  readonly observedCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly missingCount: number | null;
  readonly overallOutcome: BatchOutcome | null;
  readonly integrityIssues: BatchIntegrityIssue[];
  readonly firstOccurredAt: string | null;
  readonly lastOccurredAt: string | null;
  readonly firstReceivedAt: string | null;
  readonly lastReceivedAt: string | null;
}
