import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../persistence/queryable.js';
import { loadRejectionBudgetCounts } from './budget-seed.js';

function fakeDb(rows: { rows: number; bytes: number | string | null }[]): Queryable {
  return {
    query: vi.fn(async () => ({ rows, rowCount: rows.length })) as unknown as Queryable['query'],
  };
}

describe('loadRejectionBudgetCounts', () => {
  it('returns the durable row and byte counts', async () => {
    await expect(
      loadRejectionBudgetCounts(fakeDb([{ rows: 4, bytes: '1234' }])),
    ).resolves.toEqual({ rows: 4, bytes: 1234 });
  });

  it('defaults an empty aggregate to zero', async () => {
    await expect(loadRejectionBudgetCounts(fakeDb([{ rows: 0, bytes: null }]))).resolves.toEqual({
      rows: 0,
      bytes: 0,
    });
    await expect(loadRejectionBudgetCounts(fakeDb([]))).resolves.toEqual({ rows: 0, bytes: 0 });
  });
});
