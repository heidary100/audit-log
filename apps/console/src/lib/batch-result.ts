import { PRODUCER_ID_PATTERN } from '../api/types.js';
import type { BatchResult } from '../api/types.js';

const CANONICAL_PRODUCER_ID = new RegExp(PRODUCER_ID_PATTERN);

/** The producer part of a shareable batch route must match the contract. */
export function isValidProducerId(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= 64 &&
    CANONICAL_PRODUCER_ID.test(value)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Runtime guard for `GET /v1/producers/{producerId}/batches/{batchId}`.
 *
 * Counts and timestamps stay permissive on purpose: the view shows an explicit
 * fallback for unexpected values instead of hiding the whole result.
 */
export function isBatchResultResponse(value: unknown): value is BatchResult {
  if (!isRecord(value)) return false;
  return (
    typeof value['producerId'] === 'string' &&
    typeof value['batchId'] === 'string' &&
    typeof value['status'] === 'string' &&
    Array.isArray(value['integrityIssues'])
  );
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Stable identifiers for the contract-consistency warnings. */
export type BatchInvariantWarning =
  | 'countsShape'
  | 'countsSum'
  | 'nonFinalDeclared'
  | 'nonFinalMissing'
  | 'nonFinalOutcome'
  | 'issuesWithoutStatus'
  | 'completeDeclared'
  | 'completeMissing'
  | 'completeOutcome'
  | 'integrityOutcome'
  | 'integrityIssues';

const ENGLISH_WARNINGS: Record<BatchInvariantWarning, string> = {
  countsShape:
    'Observed, succeeded and failed counts are not all non-null integers.',
  countsSum:
    'The returned succeeded + failed counts do not equal the observed count.',
  nonFinalDeclared: 'A non-final batch must return a declared total.',
  nonFinalMissing:
    'A non-final batch must return a missing count of at least one.',
  nonFinalOutcome: 'An overall outcome was returned before completion.',
  issuesWithoutStatus:
    'Integrity issues were returned without an INTEGRITY_ERROR status.',
  completeDeclared: 'A complete batch must return a declared total.',
  completeMissing: 'A complete batch must return a missing count of zero.',
  completeOutcome: 'A complete batch must return an overall outcome.',
  integrityOutcome:
    'An integrity-error batch must not return a normal overall outcome.',
  integrityIssues:
    'An integrity-error batch must return at least one integrity issue.',
};

/**
 * Safe consistency warnings for an unexpected result shape, as stable codes so
 * the view can present them in the active language. The connected API derives
 * these invariants; the console never recomputes counts, it only flags that the
 * returned values contradict the contract or the status.
 */
export function batchInvariantWarningKeys(
  result: BatchResult,
): BatchInvariantWarning[] {
  const warnings: BatchInvariantWarning[] = [];
  const observed: unknown = result.observedCount;
  const succeeded: unknown = result.succeededCount;
  const failed: unknown = result.failedCount;
  if (!isCount(observed) || !isCount(succeeded) || !isCount(failed)) {
    warnings.push('countsShape');
  } else if (succeeded + failed !== observed) {
    warnings.push('countsSum');
  }

  const declared: unknown = result.declaredTotal;
  const missing: unknown = result.missingCount;
  const outcome: unknown = result.overallOutcome;
  const issues = result.integrityIssues;

  if (result.status === 'IN_PROGRESS' || result.status === 'INCOMPLETE') {
    if (!isCount(declared)) {
      warnings.push('nonFinalDeclared');
    }
    if (!isCount(missing) || missing < 1) {
      warnings.push('nonFinalMissing');
    }
    if (outcome !== null) {
      warnings.push('nonFinalOutcome');
    }
    if (issues.length > 0) {
      warnings.push('issuesWithoutStatus');
    }
  } else if (result.status === 'COMPLETE') {
    if (!isCount(declared)) {
      warnings.push('completeDeclared');
    }
    if (!isCount(missing) || missing !== 0) {
      warnings.push('completeMissing');
    }
    if (outcome === null || outcome === undefined) {
      warnings.push('completeOutcome');
    }
    if (issues.length > 0) {
      warnings.push('issuesWithoutStatus');
    }
  } else if (result.status === 'INTEGRITY_ERROR') {
    if (outcome !== null) {
      warnings.push('integrityOutcome');
    }
    if (issues.length === 0) {
      warnings.push('integrityIssues');
    }
  }

  return warnings;
}

/** English rendering for non-UI consumers and the existing unit contract. */
export function batchInvariantWarnings(result: BatchResult): string[] {
  return batchInvariantWarningKeys(result).map((code) => ENGLISH_WARNINGS[code]);
}
