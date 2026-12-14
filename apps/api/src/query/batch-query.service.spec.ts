import { describe, expect, it } from 'vitest';
import { BatchQueryService } from './batch-query.service.js';
import type { QueryDatabase } from './sql-database.js';
import { sqlParts } from './sql-database.js';

const UUID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

function database(items: unknown[], rejections: unknown[] = []): QueryDatabase {
  return {
    async query<Row>(query: Parameters<QueryDatabase['query']>[0]): Promise<Row[]> {
      const { text } = sqlParts(query);
      return (text.includes('ingestion_rejections') ? rejections : items) as Row[];
    },
  };
}

const items = [
  {
    observedCount: 3,
    succeededCount: 2,
    failedCount: 1,
    distinctDeclaredTotals: 1,
    declaredTotal: 3,
    distinctSources: 1,
    storedDuplicateSequences: 0,
    storedOutOfRangeSequences: 0,
    withinStaleWindow: true,
    firstOccurredAt: '2026-12-05T09:50:00.000000Z',
    lastOccurredAt: '2026-12-05T09:50:02.000000Z',
    firstReceivedAt: '2026-12-05T09:50:00.100000Z',
    lastReceivedAt: '2026-12-05T09:50:02.100000Z',
  },
];

describe('BatchQueryService', () => {
  it('returns the derived canonical batch result', async () => {
    const service = new BatchQueryService(database(items), { staleAfterSeconds: 3600 });
    await expect(service.get('admin-console', UUID)).resolves.toMatchObject({
      producerId: 'admin-console',
      batchId: UUID,
      status: 'COMPLETE',
      declaredTotal: 3,
      observedCount: 3,
      succeededCount: 2,
      failedCount: 1,
      missingCount: 0,
      overallOutcome: 'PARTIAL',
      integrityIssues: [],
    });
  });

  it('returns 404 when neither items nor attributed rejections exist', async () => {
    const empty = {
      observedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      distinctDeclaredTotals: 0,
      declaredTotal: null,
      distinctSources: 0,
      storedDuplicateSequences: 0,
      storedOutOfRangeSequences: 0,
      withinStaleWindow: false,
      firstOccurredAt: null,
      lastOccurredAt: null,
      firstReceivedAt: null,
      lastReceivedAt: null,
    };
    const service = new BatchQueryService(database([empty]), { staleAfterSeconds: 3600 });
    await expect(service.get('admin-console', UUID)).rejects.toMatchObject({ status: 404 });
  });

  it('returns an integrity result for rejections only', async () => {
    const empty = {
      observedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      distinctDeclaredTotals: 0,
      declaredTotal: null,
      distinctSources: 0,
      storedDuplicateSequences: 0,
      storedOutOfRangeSequences: 0,
      withinStaleWindow: false,
      firstOccurredAt: null,
      lastOccurredAt: null,
      firstReceivedAt: null,
      lastReceivedAt: null,
    };
    const service = new BatchQueryService(
      database([empty], [{ reason: 'SCHEMA_VIOLATION', count: 1 }]),
      { staleAfterSeconds: 3600 },
    );
    await expect(service.get('admin-console', UUID)).resolves.toMatchObject({
      status: 'INTEGRITY_ERROR',
      integrityIssues: [{ code: 'REJECTED_ITEMS', count: 1 }],
    });
  });

  it('maps a database dependency failure to 503 and rethrows unexpected errors', async () => {
    const unavailable: QueryDatabase = {
      async query() {
        throw { code: 'P1001' };
      },
    };
    await expect(
      new BatchQueryService(unavailable, { staleAfterSeconds: 3600 }).get(
        'admin-console',
        UUID,
      ),
    ).rejects.toMatchObject({ status: 503 });

    const unexpected: QueryDatabase = {
      async query() {
        throw new Error('unexpected');
      },
    };
    await expect(
      new BatchQueryService(unexpected, { staleAfterSeconds: 3600 }).get(
        'admin-console',
        UUID,
      ),
    ).rejects.toThrow('unexpected');
  });

  it('rejects cross-product batch lookups with 403 when scoped', async () => {
    let queried = false;
    const db: QueryDatabase = {
      async query() {
        queried = true;
        return [];
      },
    };
    const service = new BatchQueryService(db, { staleAfterSeconds: 3600 });
    await expect(
      service.get('pilot-b', UUID, { mode: 'scoped', allowedProducerIds: ['pilot-a'] }),
    ).rejects.toMatchObject({ status: 403 });
    expect(queried).toBe(false);

    const allowed = new BatchQueryService(database(items), { staleAfterSeconds: 3600 });
    await expect(
      allowed.get('pilot-a', UUID, { mode: 'scoped', allowedProducerIds: ['pilot-a'] }),
    ).resolves.toMatchObject({ status: 'COMPLETE' });

    const failClosed = new BatchQueryService(db, {
      staleAfterSeconds: 3600,
      requireExplicitScope: true,
    });
    await expect(failClosed.get('pilot-a', UUID)).rejects.toMatchObject({ status: 403 });
  });
});
