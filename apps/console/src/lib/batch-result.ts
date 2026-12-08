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

/**
 * Safe consistency warnings for an unexpected result shape. The connected API
 * derives these invariants; the console never recomputes counts, it only flags
 * that the returned values contradict the contract or the status.
 */
export function batchInvariantWarnings(result: BatchResult): string[] {
  const warnings: string[] = [];
  const observed: unknown = result.observedCount;
  const succeeded: unknown = result.succeededCount;
  const failed: unknown = result.failedCount;
  if (!isCount(observed) || !isCount(succeeded) || !isCount(failed)) {
    warnings.push(
      'Observed, succeeded and failed counts are not all non-null integers.',
    );
  } else if (succeeded + failed !== observed) {
    warnings.push(
      'The returned succeeded + failed counts do not equal the observed count.',
    );
  }

  const declared: unknown = result.declaredTotal;
  const missing: unknown = result.missingCount;
  const outcome: unknown = result.overallOutcome;
  const issues = result.integrityIssues;

  if (result.status === 'IN_PROGRESS' || result.status === 'INCOMPLETE') {
    if (!isCount(declared)) {
      warnings.push('A non-final batch must return a declared total.');
    }
    if (!isCount(missing) || missing < 1) {
      warnings.push('A non-final batch must return a missing count of at least one.');
    }
    if (outcome !== null) {
      warnings.push('An overall outcome was returned before completion.');
    }
    if (issues.length > 0) {
      warnings.push(
        'Integrity issues were returned without an INTEGRITY_ERROR status.',
      );
    }
  } else if (result.status === 'COMPLETE') {
    if (!isCount(declared)) {
      warnings.push('A complete batch must return a declared total.');
    }
    if (!isCount(missing) || missing !== 0) {
      warnings.push('A complete batch must return a missing count of zero.');
    }
    if (outcome === null || outcome === undefined) {
      warnings.push('A complete batch must return an overall outcome.');
    }
    if (issues.length > 0) {
      warnings.push(
        'Integrity issues were returned without an INTEGRITY_ERROR status.',
      );
    }
  } else if (result.status === 'INTEGRITY_ERROR') {
    if (outcome !== null) {
      warnings.push(
        'An integrity-error batch must not return a normal overall outcome.',
      );
    }
    if (issues.length === 0) {
      warnings.push(
        'An integrity-error batch must return at least one integrity issue.',
      );
    }
  }

  return warnings;
}
