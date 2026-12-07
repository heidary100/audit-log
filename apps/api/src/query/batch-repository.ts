import { Prisma } from '../generated/prisma/client.js';
import type { BatchAggregate, BatchRejectionCount } from './batch-derivation.js';
import type { QueryDatabase } from './sql-database.js';

interface BatchItemsRow {
  readonly observedCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly distinctDeclaredTotals: number;
  readonly declaredTotal: number | null;
  readonly distinctSources: number;
  readonly storedDuplicateSequences: number;
  readonly storedOutOfRangeSequences: number;
  readonly withinStaleWindow: boolean;
  readonly firstOccurredAt: string | null;
  readonly lastOccurredAt: string | null;
  readonly firstReceivedAt: string | null;
  readonly lastReceivedAt: string | null;
}

interface BatchRejectionRow {
  readonly reason: string;
  readonly count: number;
}

const TIMESTAMP_TEXT = (expression: string): Prisma.Sql =>
  Prisma.raw(
    `to_char((${expression}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  );

/**
 * Two indexed aggregate reads for the exact trusted `(producerId, batchId)`
 * pair: stored items and attributed rejections. No rows are loaded into
 * memory and no summary row is read or written.
 */
export async function loadBatchAggregate(
  db: QueryDatabase,
  producerId: string,
  batchId: string,
  staleAfterSeconds: number,
): Promise<BatchAggregate> {
  const itemRows = await db.query<BatchItemsRow>(
    Prisma.sql`SELECT
  count(*)::int AS "observedCount",
  count(*) FILTER (WHERE "outcome" = 'SUCCESS')::int AS "succeededCount",
  count(*) FILTER (WHERE "outcome" = 'FAILURE')::int AS "failedCount",
  count(DISTINCT "batchTotal")::int AS "distinctDeclaredTotals",
  min("batchTotal")::int AS "declaredTotal",
  count(DISTINCT ("sourceProduct", "sourceEnvironment"))::int AS "distinctSources",
  ${TIMESTAMP_TEXT('min("occurredAt")')} AS "firstOccurredAt",
  ${TIMESTAMP_TEXT('max("occurredAt")')} AS "lastOccurredAt",
  ${TIMESTAMP_TEXT('min("receivedAt")')} AS "firstReceivedAt",
  ${TIMESTAMP_TEXT('max("receivedAt")')} AS "lastReceivedAt",
  count(*) FILTER (
    WHERE "batchSequence" IS NOT NULL
      AND ("batchSequence" < 0 OR ("batchTotal" IS NOT NULL AND "batchSequence" >= "batchTotal"))
  )::int AS "storedOutOfRangeSequences",
  (
    SELECT count(*)::int
    FROM (
      SELECT "batchSequence"
      FROM audit_events
      WHERE "producerId" = ${producerId}
        AND "batchId" = ${batchId}::uuid
        AND "batchSequence" IS NOT NULL
      GROUP BY "batchSequence"
      HAVING count(*) > 1
    ) AS duplicate_sequences
  ) AS "storedDuplicateSequences",
  COALESCE(
    max("receivedAt") >= now() - (${staleAfterSeconds} * interval '1 second'),
    false
  ) AS "withinStaleWindow"
FROM audit_events
WHERE "producerId" = ${producerId}
  AND "batchId" = ${batchId}::uuid`,
  );

  const rejectionRows = await db.query<BatchRejectionRow>(
    Prisma.sql`SELECT "reason"::text AS "reason", count(*)::int AS "count"
FROM ingestion_rejections
WHERE "producerId" = ${producerId}
  AND "batchId" = ${batchId}::uuid
GROUP BY "reason"`,
  );

  const items = itemRows[0];
  if (items === undefined) {
    throw new Error('Batch aggregate query returned no rows');
  }

  const rejections: BatchRejectionCount[] = rejectionRows.map((row) => ({
    reason: row.reason,
    count: row.count,
  }));

  return {
    observedCount: items.observedCount,
    succeededCount: items.succeededCount,
    failedCount: items.failedCount,
    distinctDeclaredTotals: items.distinctDeclaredTotals,
    declaredTotal: items.declaredTotal,
    distinctSources: items.distinctSources,
    storedDuplicateSequences: items.storedDuplicateSequences,
    storedOutOfRangeSequences: items.storedOutOfRangeSequences,
    newestWithinStaleWindow: items.withinStaleWindow,
    firstOccurredAt: items.firstOccurredAt,
    lastOccurredAt: items.lastOccurredAt,
    firstReceivedAt: items.firstReceivedAt,
    lastReceivedAt: items.lastReceivedAt,
    rejections,
  };
}
