import { describe, expect, it } from 'vitest';
import type { BatchResult } from '../api/types.js';
import {
  batchInvariantWarnings,
  isBatchResultResponse,
  isValidProducerId,
} from './batch-result.js';

const bounds = {
  firstOccurredAt: '2026-12-05T09:00:00.000Z',
  lastOccurredAt: '2026-12-05T09:10:00.000Z',
  firstReceivedAt: '2026-12-05T09:00:01.000Z',
  lastReceivedAt: '2026-12-05T09:10:01.000Z',
};

function result(overrides: Partial<BatchResult> = {}): BatchResult {
  return {
    producerId: 'admin-console',
    batchId: '99999999-9999-4999-8999-999999999999',
    status: 'COMPLETE',
    declaredTotal: 2,
    observedCount: 2,
    succeededCount: 1,
    failedCount: 1,
    missingCount: 0,
    overallOutcome: 'PARTIAL',
    integrityIssues: [],
    ...bounds,
    ...overrides,
  };
}

describe('isValidProducerId', () => {
  it('accepts the canonical producer pattern and length', () => {
    expect(isValidProducerId('admin-console')).toBe(true);
    expect(isValidProducerId('a')).toBe(true);
    expect(isValidProducerId('a'.repeat(64))).toBe(true);
  });

  it('rejects empty, oversized and non-canonical producers', () => {
    expect(isValidProducerId('')).toBe(false);
    expect(isValidProducerId('a'.repeat(65))).toBe(false);
    expect(isValidProducerId('Admin-Console')).toBe(false);
    expect(isValidProducerId('-leading')).toBe(false);
    expect(isValidProducerId('has space')).toBe(false);
  });
});

describe('isBatchResultResponse', () => {
  it('accepts a batch result envelope with an issues array', () => {
    expect(isBatchResultResponse(result())).toBe(true);
    expect(
      isBatchResultResponse({
        producerId: 'admin-console',
        batchId: 'batch',
        status: 'FUTURE',
        integrityIssues: [],
      }),
    ).toBe(true);
  });

  it('rejects non-objects and missing identity/status/issues fields', () => {
    for (const value of [null, undefined, 'batch', 42, [], {}]) {
      expect(isBatchResultResponse(value)).toBe(false);
    }
    expect(isBatchResultResponse({ ...result(), producerId: 42 })).toBe(false);
    expect(isBatchResultResponse({ ...result(), batchId: null })).toBe(false);
    expect(isBatchResultResponse({ ...result(), status: false })).toBe(false);
    expect(isBatchResultResponse({ ...result(), integrityIssues: {} })).toBe(
      false,
    );
  });
});

describe('batchInvariantWarnings', () => {
  it('accepts consistent results for every known status', () => {
    expect(batchInvariantWarnings(result())).toEqual([]);
    expect(
      batchInvariantWarnings(
        result({
          status: 'IN_PROGRESS',
          observedCount: 1,
          succeededCount: 1,
          failedCount: 0,
          missingCount: 1,
          overallOutcome: null,
        }),
      ),
    ).toEqual([]);
    expect(
      batchInvariantWarnings(
        result({
          status: 'INCOMPLETE',
          observedCount: 1,
          succeededCount: 0,
          failedCount: 1,
          missingCount: 1,
          overallOutcome: null,
        }),
      ),
    ).toEqual([]);
    expect(
      batchInvariantWarnings(
        result({
          status: 'INTEGRITY_ERROR',
          declaredTotal: null,
          observedCount: 2,
          succeededCount: 1,
          failedCount: 1,
          missingCount: null,
          overallOutcome: null,
          integrityIssues: [{ code: 'DUPLICATE_SEQUENCE', count: 1 }],
        }),
      ),
    ).toEqual([]);
  });

  it('flags missing non-null counts and a broken partition', () => {
    expect(
      batchInvariantWarnings(
        result({ observedCount: null as unknown as number }),
      ),
    ).toContain(
      'Observed, succeeded and failed counts are not all non-null integers.',
    );
    expect(
      batchInvariantWarnings(
        result({ succeededCount: Number.NaN }),
      ),
    ).toContain(
      'Observed, succeeded and failed counts are not all non-null integers.',
    );
    expect(
      batchInvariantWarnings(
        result({ failedCount: '1' as unknown as number }),
      ),
    ).toContain(
      'Observed, succeeded and failed counts are not all non-null integers.',
    );
    expect(
      batchInvariantWarnings(result({ succeededCount: 3, failedCount: 0 })),
    ).toContain(
      'The returned succeeded + failed counts do not equal the observed count.',
    );
  });

  it('flags every non-final status inconsistency', () => {
    const warnings = batchInvariantWarnings(
      result({
        status: 'IN_PROGRESS',
        declaredTotal: null,
        observedCount: 1,
        succeededCount: 1,
        failedCount: 0,
        missingCount: 0,
        overallOutcome: 'SUCCESS',
        integrityIssues: [{ code: 'REJECTED_ITEMS', count: 1 }],
      }),
    );
    expect(warnings).toEqual([
      'A non-final batch must return a declared total.',
      'A non-final batch must return a missing count of at least one.',
      'An overall outcome was returned before completion.',
      'Integrity issues were returned without an INTEGRITY_ERROR status.',
    ]);
  });

  it('flags every complete status inconsistency', () => {
    const warnings = batchInvariantWarnings(
      result({
        declaredTotal: null,
        missingCount: 1,
        overallOutcome: null,
        integrityIssues: [{ code: 'REJECTED_ITEMS', count: 1 }],
      }),
    );
    expect(warnings).toEqual([
      'A complete batch must return a declared total.',
      'A complete batch must return a missing count of zero.',
      'A complete batch must return an overall outcome.',
      'Integrity issues were returned without an INTEGRITY_ERROR status.',
    ]);
  });

  it('flags integrity-error inconsistencies without inferring an outcome', () => {
    expect(
      batchInvariantWarnings(
        result({
          status: 'INTEGRITY_ERROR',
          overallOutcome: 'SUCCESS',
          integrityIssues: [],
        }),
      ),
    ).toEqual([
      'An integrity-error batch must not return a normal overall outcome.',
      'An integrity-error batch must return at least one integrity issue.',
    ]);
  });

  it('applies no status-conditional rules to an unknown status', () => {
    expect(
      batchInvariantWarnings(
        result({
          status: 'FUTURE_STATUS',
          declaredTotal: null,
          missingCount: null,
          overallOutcome: null,
          integrityIssues: [],
        }),
      ),
    ).toEqual([]);
  });
});
