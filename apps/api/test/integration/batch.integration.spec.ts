import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BatchQueryService } from '../../src/query/batch-query.service.js';
import { PgQueryDatabase } from '../../src/query/sql-database.js';
import { insertAcceptedEvent } from '../../src/persistence/event-repository.js';
import {
  appPool,
  integrationEnabled,
  makeEventRecord,
  migrationPool,
  queryable,
  uuid,
} from './helpers.js';

const enabled = integrationEnabled;

describe.skipIf(!enabled)('batch derivation against live PostgreSQL', () => {
  let app: Pool;
  let migration: Pool;

  beforeAll(() => {
    app = appPool();
    migration = migrationPool();
  });

  afterAll(async () => {
    await app.end();
    await migration.end();
  });

  function service(staleAfterSeconds = 3600): BatchQueryService {
    return new BatchQueryService(new PgQueryDatabase(app), { staleAfterSeconds });
  }

  async function insert(
    overrides: Parameters<typeof makeEventRecord>[0] = {},
  ): Promise<ReturnType<typeof makeEventRecord>> {
    const record = makeEventRecord(overrides);
    expect((await insertAcceptedEvent(queryable(app), record)).class).toBe('accepted');
    return record;
  }

  async function insertRejection(
    producerId: string,
    batchId: string | null,
    reason: string,
  ): Promise<void> {
    await app.query(
      `INSERT INTO ingestion_rejections
        ("reason", "producerId", "batchId", "bodySha256", "bodySize", "rejectionKey")
       VALUES ($1::"RejectionReason", $2, $3::uuid, $4, 1, $5)`,
      [reason, producerId, batchId, randomBytes(32), randomBytes(32)],
    );
  }

  it('derives IN_PROGRESS then COMPLETE with the canonical outcome and counts', async () => {
    const producerId = `producer-${uuid()}`;
    const batchId = uuid();
    const first = await insert({
      producerId,
      batchId,
      batchSequence: 0,
      batchTotal: 3,
      outcome: 'SUCCESS',
    });
    await insert({
      producerId,
      batchId,
      batchSequence: 1,
      batchTotal: 3,
      outcome: 'FAILURE',
    });

    await expect(service().get(producerId, batchId)).resolves.toMatchObject({
      status: 'IN_PROGRESS',
      declaredTotal: 3,
      observedCount: 2,
      succeededCount: 1,
      failedCount: 1,
      missingCount: 1,
      overallOutcome: null,
      integrityIssues: [],
      firstOccurredAt: expect.any(String),
      lastOccurredAt: expect.any(String),
      firstReceivedAt: expect.any(String),
      lastReceivedAt: expect.any(String),
    });
    expect((await service().get(producerId, batchId))?.observedCount).toBe(2);

    await insert({
      producerId,
      batchId,
      batchSequence: 2,
      batchTotal: 3,
      outcome: 'SUCCESS',
    });
    await expect(service().get(producerId, batchId)).resolves.toMatchObject({
      status: 'COMPLETE',
      declaredTotal: 3,
      observedCount: 3,
      succeededCount: 2,
      failedCount: 1,
      missingCount: 0,
      overallOutcome: 'PARTIAL',
      integrityIssues: [],
    });
    expect(first.batchSequence).toBe(0);
  });

  it('reports INCOMPLETE after the staleness window using the database clock', async () => {
    const producerId = `producer-${uuid()}`;
    const batchId = uuid();
    const record = await insert({
      producerId,
      batchId,
      batchSequence: 0,
      batchTotal: 2,
    });
    await migration.query(
      `UPDATE audit_events SET "receivedAt" = now() - interval '2 hours' WHERE "eventId" = $1::uuid`,
      [record.eventId],
    );
    await expect(service(60).get(producerId, batchId)).resolves.toMatchObject({
      status: 'INCOMPLETE',
      missingCount: 1,
      overallOutcome: null,
    });
  });

  it('treats an item exactly at the staleness boundary as in progress', async () => {
    const client = await app.connect();
    try {
      await client.query('BEGIN');
      const producerId = `producer-${uuid()}`;
      const batchId = uuid();
      const record = makeEventRecord({
        producerId,
        batchId,
        batchSequence: 0,
        batchTotal: 2,
      });
      expect((await insertAcceptedEvent(queryable(client), record)).class).toBe('accepted');
      const service = new BatchQueryService(new PgQueryDatabase(client), {
        staleAfterSeconds: 0,
      });
      await expect(service.get(producerId, batchId)).resolves.toMatchObject({
        status: 'IN_PROGRESS',
        missingCount: 1,
      });
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });

  it('reports inconsistent declared totals, sources and observed excess', async () => {
    const producerId = `producer-${uuid()}`;
    const totalsBatch = uuid();
    await insert({ producerId, batchId: totalsBatch, batchSequence: 0, batchTotal: 2 });
    await insert({ producerId, batchId: totalsBatch, batchSequence: 1, batchTotal: 3 });
    await expect(service().get(producerId, totalsBatch)).resolves.toMatchObject({
      status: 'INTEGRITY_ERROR',
      declaredTotal: null,
      overallOutcome: null,
      integrityIssues: [{ code: 'INCONSISTENT_DECLARED_TOTAL', count: 2 }],
    });

    const sourceBatch = uuid();
    await insert({
      producerId,
      batchId: sourceBatch,
      batchSequence: 0,
      batchTotal: 2,
      sourceProduct: 'admin-console',
    });
    await insert({
      producerId,
      batchId: sourceBatch,
      batchSequence: 1,
      batchTotal: 2,
      sourceProduct: 'other-product',
    });
    await expect(service().get(producerId, sourceBatch)).resolves.toMatchObject({
      status: 'INTEGRITY_ERROR',
      integrityIssues: [{ code: 'INCONSISTENT_SOURCE', count: 2 }],
    });
  });

  it('attributes duplicate/out-of-range/other rejections and ignores unattributable ones', async () => {
    const producerId = `producer-${uuid()}`;
    const batchId = uuid();
    await insert({ producerId, batchId, batchSequence: 0, batchTotal: 3 });
    await insertRejection(producerId, batchId, 'DUPLICATE_BATCH_SEQUENCE');
    await insertRejection(producerId, batchId, 'BATCH_SEQUENCE_OUT_OF_RANGE');
    await insertRejection(producerId, batchId, 'SCHEMA_VIOLATION');
    await insertRejection(producerId, null, 'SCHEMA_VIOLATION');
    await insertRejection(`other-${producerId}`, batchId, 'SCHEMA_VIOLATION');

    await expect(service().get(producerId, batchId)).resolves.toMatchObject({
      status: 'INTEGRITY_ERROR',
      integrityIssues: [
        { code: 'DUPLICATE_SEQUENCE', count: 1 },
        { code: 'SEQUENCE_OUT_OF_RANGE', count: 1 },
        { code: 'REJECTED_ITEMS', count: 1 },
      ],
    });
  });

  it('derives a rejections-only batch as INTEGRITY_ERROR and an unknown batch as 404', async () => {
    const producerId = `producer-${uuid()}`;
    const batchId = uuid();
    await insertRejection(producerId, batchId, 'SCHEMA_VIOLATION');
    await expect(service().get(producerId, batchId)).resolves.toMatchObject({
      status: 'INTEGRITY_ERROR',
      declaredTotal: null,
      observedCount: 0,
      missingCount: null,
      overallOutcome: null,
      firstOccurredAt: null,
      lastOccurredAt: null,
      firstReceivedAt: null,
      lastReceivedAt: null,
      integrityIssues: [{ code: 'REJECTED_ITEMS', count: 1 }],
    });

    await expect(service().get(producerId, uuid())).rejects.toMatchObject({ status: 404 });
  });

  it('isolates the same batchId across producers and leaves row counts unchanged', async () => {
    const batchId = uuid();
    const producerA = `producer-a-${uuid()}`;
    const producerB = `producer-b-${uuid()}`;
    await insert({
      producerId: producerA,
      batchId,
      batchSequence: 0,
      batchTotal: 2,
    });
    await insert({
      producerId: producerB,
      batchId,
      batchSequence: 0,
      batchTotal: 2,
      outcome: 'FAILURE',
    });

    const before = await app.query<{ events: number; rejections: number }>(
      `SELECT
         (SELECT count(*)::int FROM audit_events) AS events,
         (SELECT count(*)::int FROM ingestion_rejections) AS rejections`,
    );
    const [a, b] = await Promise.all([
      service().get(producerA, batchId),
      service().get(producerB, batchId),
    ]);
    expect(a.observedCount).toBe(1);
    expect(b.observedCount).toBe(1);
    expect(a.succeededCount).toBe(1);
    expect(b.succeededCount).toBe(0);
    expect(a.failedCount).toBe(0);
    expect(b.failedCount).toBe(1);
    expect(a.producerId).toBe(producerA);
    expect(b.producerId).toBe(producerB);
    const after = await app.query<{ events: number; rejections: number }>(
      `SELECT
         (SELECT count(*)::int FROM audit_events) AS events,
         (SELECT count(*)::int FROM ingestion_rejections) AS rejections`,
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
  });
});
