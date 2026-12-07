import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BATCH_POSITION_CONSTRAINT,
  insertAcceptedEvent,
  type EventInsertOutcome,
} from '../../src/persistence/event-repository.js';
import {
  appPool,
  expectSqlState,
  integrationEnabled,
  makeEventRecord,
  queryable,
  uuid,
} from './helpers.js';

const enabled = integrationEnabled;

describe.skipIf(!enabled)('persistence against the project PostgreSQL', () => {
  let app: Pool;
  let migration: Pool;

  beforeAll(() => {
    app = appPool();
    migration = appPool();
  });

  afterAll(async () => {
    await app.end();
    await migration.end();
  });

  it('has the documented catalog, indexes and append-only privileges', async () => {
    const constraints = await app.query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
       WHERE conrelid IN ('audit_events'::regclass, 'ingestion_rejections'::regclass)`,
    );
    const names = constraints.rows.map((row) => row.conname);
    expect(names).toEqual(
      expect.arrayContaining([
        'audit_events_eventId_key',
        'audit_events_batch_sequence_check',
        'audit_events_batch_fields_check',
        'ingestion_rejections_rejectionKey_key',
      ]),
    );

    const indexes = await app.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes
       WHERE tablename IN ('audit_events', 'ingestion_rejections')`,
    );
    const partial = indexes.rows.find((row) => row.indexname === BATCH_POSITION_CONSTRAINT);
    expect(partial?.indexdef).toContain('WHERE ("batchId" IS NOT NULL)');
    const batchQuery = indexes.rows.find(
      (row) => row.indexname === 'audit_events_batchId_occurredAt_id_idx',
    );
    expect(batchQuery?.indexdef).toContain(
      '("batchId", "occurredAt" DESC, id DESC)',
    );

    const privileges = await app.query<{
      ins: boolean;
      sel: boolean;
      upd: boolean;
      del: boolean;
      create_schema: boolean;
    }>(
      `SELECT
         has_table_privilege(current_user, 'audit_events', 'INSERT') AS ins,
         has_table_privilege(current_user, 'audit_events', 'SELECT') AS sel,
         has_table_privilege(current_user, 'audit_events', 'UPDATE') AS upd,
         has_table_privilege(current_user, 'audit_events', 'DELETE') AS del,
         has_schema_privilege(current_user, 'public', 'CREATE') AS create_schema`,
    );
    expect(privileges.rows[0]).toEqual({
      ins: true,
      sel: true,
      upd: false,
      del: false,
      create_schema: false,
    });
  });

  it('inserts and selects as audit_app but denies UPDATE, DELETE and DDL', async () => {
    const record = makeEventRecord({ producerId: `producer-${uuid()}` });
    expect(await insertAcceptedEvent(queryable(app), record)).toMatchObject({
      class: 'accepted',
    });

    const selected = await app.query('SELECT "eventId" FROM audit_events WHERE "eventId" = $1::uuid', [
      record.eventId,
    ]);
    expect(selected.rowCount).toBe(1);

    await expectSqlState(
      () =>
        app.query('UPDATE audit_events SET "producerId" = $1 WHERE "eventId" = $2::uuid', [
          'x',
          record.eventId,
        ]),
      '42501',
    );
    await expectSqlState(
      () => app.query('DELETE FROM audit_events WHERE "eventId" = $1::uuid', [record.eventId]),
      '42501',
    );
    await expectSqlState(
      () => app.query('CREATE TABLE app_should_not_create (id integer)'),
      '42501',
    );
  });

  it('stores one row per eventId and classifies duplicate vs conflict', async () => {
    const record = makeEventRecord({ producerId: `producer-${uuid()}` });
    expect((await insertAcceptedEvent(queryable(app), record)).class).toBe('accepted');
    expect(await insertAcceptedEvent(queryable(app), record)).toEqual({ class: 'duplicate' });

    const conflicting = {
      ...record,
      contentHash: Buffer.alloc(32, 9),
    };
    expect(await insertAcceptedEvent(queryable(app), conflicting)).toEqual({
      class: 'rejected',
      reason: 'CONFLICTING_EVENT_ID',
    });

    const count = await app.query('SELECT count(*)::int AS count FROM audit_events WHERE "eventId" = $1::uuid', [
      record.eventId,
    ]);
    expect(count.rows[0]?.count).toBe(1);
  });

  it('enforces the batch field completeness check', async () => {
    const base = `INSERT INTO audit_events
      ("eventId", "producerId", "contentHash", "schemaVersion", "event", "batchId", "batchSequence", "batchTotal")
      VALUES ($1::uuid, $2, $3, '1.0', '{}'::jsonb, $4::uuid, $5, $6)`;
    const producerId = `producer-${uuid()}`;
    await expectSqlState(
      () => app.query(base, [uuid(), producerId, Buffer.alloc(32, 1), uuid(), null, null]),
      '23514',
    );
    await expectSqlState(
      () => app.query(base, [uuid(), producerId, Buffer.alloc(32, 1), uuid(), -1, 2]),
      '23514',
    );
    await expectSqlState(
      () => app.query(base, [uuid(), producerId, Buffer.alloc(32, 1), uuid(), 0, 0]),
      '23514',
    );
  });

  it('enforces the partial batch position index, check constraint and R-06', async () => {
    const producerId = `producer-${uuid()}`;
    const batchId = uuid();
    const first = makeEventRecord({
      producerId,
      batchId,
      batchSequence: 0,
      batchTotal: 2,
    });
    expect((await insertAcceptedEvent(queryable(app), first)).class).toBe('accepted');

    const samePosition = makeEventRecord({
      producerId,
      batchId,
      batchSequence: 0,
      batchTotal: 2,
    });
    expect(await insertAcceptedEvent(queryable(app), samePosition)).toEqual({
      class: 'rejected',
      reason: 'DUPLICATE_BATCH_SEQUENCE',
    });

    const outOfRange = makeEventRecord({
      producerId,
      batchId,
      batchSequence: 2,
      batchTotal: 2,
    });
    expect(await insertAcceptedEvent(queryable(app), outOfRange)).toEqual({
      class: 'rejected',
      reason: 'BATCH_SEQUENCE_OUT_OF_RANGE',
    });
  });

  it('stores one row for concurrent identical deliveries', async () => {
    const record = makeEventRecord({ producerId: `producer-${uuid()}` });
    const outcomes = await Promise.all([
      insertAcceptedEvent(queryable(app), record),
      insertAcceptedEvent(queryable(migration), record),
    ]);
    expect(outcomes.map((outcome) => outcome.class).sort()).toEqual(['accepted', 'duplicate']);
    const count = await app.query('SELECT count(*)::int AS count FROM audit_events WHERE "eventId" = $1::uuid', [
      record.eventId,
    ]);
    expect(count.rows[0]?.count).toBe(1);
  });

  it('stores one row for concurrent conflicting deliveries', async () => {
    const record = makeEventRecord({ producerId: `producer-${uuid()}` });
    const conflicting = { ...record, contentHash: Buffer.alloc(32, 5) };
    const outcomes: EventInsertOutcome[] = await Promise.all([
      insertAcceptedEvent(queryable(app), record),
      insertAcceptedEvent(queryable(migration), conflicting),
    ]);
    const classes = outcomes.map((outcome) =>
      outcome.class === 'rejected' ? outcome.reason : outcome.class,
    );
    expect(classes.sort()).toEqual(['CONFLICTING_EVENT_ID', 'accepted']);
  });

  it('stores one row for concurrent different events at the same batch position', async () => {
    const producerId = `producer-${uuid()}`;
    const batchId = uuid();
    const first = makeEventRecord({ producerId, batchId, batchSequence: 0, batchTotal: 2 });
    const second = makeEventRecord({ producerId, batchId, batchSequence: 0, batchTotal: 2 });
    const outcomes = await Promise.all([
      insertAcceptedEvent(queryable(app), first),
      insertAcceptedEvent(queryable(migration), second),
    ]);
    const classes = outcomes.map((outcome) =>
      outcome.class === 'rejected' ? outcome.reason : outcome.class,
    );
    expect(classes.sort()).toEqual(['DUPLICATE_BATCH_SEQUENCE', 'accepted']);
  });

  it('scopes batch positions by trusted producer and counts items exactly', async () => {
    const batchId = uuid();
    const first = makeEventRecord({
      producerId: `producer-a-${uuid()}`,
      batchId,
      batchSequence: 0,
      batchTotal: 1,
    });
    const second = makeEventRecord({
      producerId: `producer-b-${uuid()}`,
      batchId,
      batchSequence: 0,
      batchTotal: 1,
    });

    expect((await insertAcceptedEvent(queryable(app), first)).class).toBe('accepted');
    expect((await insertAcceptedEvent(queryable(app), second)).class).toBe('accepted');

    const count = await app.query('SELECT count(*)::int AS count FROM audit_events WHERE "batchId" = $1::uuid', [
      batchId,
    ]);
    expect(count.rows[0]?.count).toBe(2);
  });
});
