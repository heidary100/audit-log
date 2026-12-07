import { describe, expect, it } from 'vitest';
import { loadBatchAggregate } from './batch-repository.js';
import { sqlParts, type QueryDatabase } from './sql-database.js';

const UUID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

function database(
  itemRows: unknown[],
  rejectionRows: unknown[] = [],
): QueryDatabase & { calls: { text: string; values: unknown[] }[] } {
  const calls: { text: string; values: unknown[] }[] = [];
  return {
    calls,
    async query<Row>(query: Parameters<QueryDatabase['query']>[0]): Promise<Row[]> {
      const { text, values } = sqlParts(query);
      calls.push({ text, values });
      return (text.includes('ingestion_rejections') ? rejectionRows : itemRows) as Row[];
    },
  };
}

function itemRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    observedCount: 2,
    succeededCount: 1,
    failedCount: 1,
    distinctDeclaredTotals: 1,
    declaredTotal: 3,
    distinctSources: 1,
    storedDuplicateSequences: 0,
    storedOutOfRangeSequences: 0,
    withinStaleWindow: true,
    firstOccurredAt: '2026-12-05T09:50:00.000000Z',
    lastOccurredAt: '2026-12-05T09:50:01.000000Z',
    firstReceivedAt: '2026-12-05T09:50:00.100000Z',
    lastReceivedAt: '2026-12-05T09:50:01.100000Z',
    ...overrides,
  };
}

describe('loadBatchAggregate', () => {
  it('reads items and attributed rejections with bound parameters', async () => {
    const db = database(
      [itemRow()],
      [
        { reason: 'DUPLICATE_BATCH_SEQUENCE', count: 1 },
        { reason: 'SCHEMA_VIOLATION', count: 2 },
      ],
    );
    await expect(loadBatchAggregate(db, 'admin-console', UUID, 3600)).resolves.toEqual({
      observedCount: 2,
      succeededCount: 1,
      failedCount: 1,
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
      rejections: [
        { reason: 'DUPLICATE_BATCH_SEQUENCE', count: 1 },
        { reason: 'SCHEMA_VIOLATION', count: 2 },
      ],
    });

    expect(db.calls).toHaveLength(2);
    expect(db.calls[0]?.text).toContain('FROM audit_events');
    expect(db.calls[0]?.text).toContain('"producerId" = $1');
    expect(db.calls[0]?.text).toContain('"batchId" = $2::uuid');
    expect(db.calls[0]?.text).toContain('now() - ($3 * interval \'1 second\')');
    expect(db.calls[0]?.values).toEqual([
      'admin-console',
      UUID,
      3600,
      'admin-console',
      UUID,
    ]);
    expect(db.calls[1]?.text).toContain('FROM ingestion_rejections');
    expect(db.calls[1]?.values).toEqual(['admin-console', UUID]);
  });

  it('maps empty aggregates and no rejections', async () => {
    const db = database([
      itemRow({
        observedCount: 0,
        succeededCount: 0,
        failedCount: 0,
        distinctDeclaredTotals: 0,
        declaredTotal: null,
        distinctSources: 0,
        withinStaleWindow: false,
        firstOccurredAt: null,
        lastOccurredAt: null,
        firstReceivedAt: null,
        lastReceivedAt: null,
      }),
    ]);
    await expect(loadBatchAggregate(db, 'admin-console', UUID, 3600)).resolves.toMatchObject({
      observedCount: 0,
      declaredTotal: null,
      newestWithinStaleWindow: false,
      rejections: [],
    });
  });

  it('fails closed if the aggregate query returns no row', async () => {
    await expect(loadBatchAggregate(database([]), 'admin-console', UUID, 3600)).rejects.toThrow(
      /returned no rows/,
    );
  });
});
