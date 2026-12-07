import type { RejectionBudgetCounts } from './budget-service.js';
import type { Queryable } from '../persistence/queryable.js';

interface CountRow {
  readonly rows: number;
  readonly bytes: number | string | null;
}

/** Startup/periodic seed from the durable rejection store. */
export async function loadRejectionBudgetCounts(
  db: Queryable,
): Promise<RejectionBudgetCounts> {
  const result = await db.query<CountRow>(
    `SELECT count(*)::int AS rows,
            COALESCE(sum("bodySize"), 0)::bigint AS bytes
     FROM ingestion_rejections`,
  );
  const row = result.rows[0];
  return {
    rows: row?.rows ?? 0,
    bytes: Number(row?.bytes ?? 0),
  };
}
