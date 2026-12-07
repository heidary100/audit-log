import { Buffer } from 'node:buffer';
import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateCursorKeyConfig } from '../../src/config/cursor-key.js';
import { CursorCodec } from '../../src/query/cursor.js';
import { EventQueryService } from '../../src/query/event-query.service.js';
import { insertAcceptedEvent } from '../../src/persistence/event-repository.js';
import { PgQueryDatabase } from '../../src/query/sql-database.js';
import {
  appPool,
  integrationEnabled,
  makeEventRecord,
  queryable,
  uuid,
} from './helpers.js';

const enabled = integrationEnabled;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function service(db: PgQueryDatabase): EventQueryService {
  return new EventQueryService(
    db,
    new CursorCodec({
      keys: validateCursorKeyConfig({
        activeKey: Buffer.alloc(32, 12).toString('base64'),
        activeKeyId: 'visibility-key',
      }),
      ttlSeconds: 900,
    }),
    { visibilityLagSeconds: 30 },
  );
}

describe.skipIf(!enabled)('incremental traversal under concurrent transactions', () => {
  let app: Pool;
  let held: PoolClient;

  beforeAll(async () => {
    app = appPool();
    held = await app.connect();
  });

  afterAll(async () => {
    held.release();
    await app.end();
  });

  it(
    'does not permanently miss a transaction that commits inside the timeout and before the horizon',
    async () => {
      const producerId = `producer-${uuid()}`;
      const inFlight = makeEventRecord({
        producerId,
        occurredAt: '2026-12-05T09:41:00.000001Z',
      });
      const later = makeEventRecord({
        producerId,
        occurredAt: '2026-12-05T09:41:00.000002Z',
      });

      await held.query('BEGIN');
      const inserted = await insertAcceptedEvent(queryable(held), inFlight);
      expect(inserted.class).toBe('accepted');

      // A later event commits while T1 remains open. Its receivedAt is later
      // than the in-flight row's, but both are inside the visibility horizon.
      expect((await insertAcceptedEvent(queryable(app), later)).class).toBe('accepted');

      const firstPoll = await service(new PgQueryDatabase(app)).list({
        order: 'receivedAt.asc',
        limit: 50,
        cursor: undefined,
        from: undefined,
        to: undefined,
        receivedFrom: undefined,
        receivedTo: undefined,
        category: undefined,
        action: undefined,
        outcome: undefined,
        producerId,
        sourceProduct: undefined,
        sourceEnvironment: undefined,
        actorType: undefined,
        actorId: undefined,
        entityType: undefined,
        entityId: undefined,
        batchId: undefined,
        requestId: undefined,
        correlationId: undefined,
      });
      expect(firstPoll.items).toEqual([]);
      expect(firstPoll.nextCursor).toBeNull();

      // Commit T1 comfortably inside the enforced 25 s transaction_timeout.
      await held.query('COMMIT');

      // Wait until the 30 s visibility horizon has passed both receivedAt values.
      await sleep(31_000);

      const afterHorizon = await service(new PgQueryDatabase(app)).list({
        order: 'receivedAt.asc',
        limit: 50,
        cursor: firstPoll.nextCursor ?? undefined,
        from: undefined,
        to: undefined,
        receivedFrom: undefined,
        receivedTo: undefined,
        category: undefined,
        action: undefined,
        outcome: undefined,
        producerId,
        sourceProduct: undefined,
        sourceEnvironment: undefined,
        actorType: undefined,
        actorId: undefined,
        entityType: undefined,
        entityId: undefined,
        batchId: undefined,
        requestId: undefined,
        correlationId: undefined,
      });
      const ids = afterHorizon.items.map((item) => (item.event as { eventId: string }).eventId);
      expect(ids.filter((id) => id === inFlight.eventId)).toHaveLength(1);
      expect(ids).toContain(later.eventId);
    },
    90_000,
  );

  it('aborts a transaction held past the enforced transaction_timeout', async () => {
    const producerId = `producer-${uuid()}`;
    const record = makeEventRecord({
      producerId,
      occurredAt: '2026-12-05T09:41:00.000001Z',
    });
    const timeoutClient = await app.connect();
    timeoutClient.on('error', () => undefined);
    try {
      await timeoutClient.query("SET transaction_timeout = '500ms'");
      await timeoutClient.query('BEGIN');
      expect((await insertAcceptedEvent(queryable(timeoutClient), record)).class).toBe(
        'accepted',
      );
      await sleep(700);
      await expect(timeoutClient.query('COMMIT')).rejects.toThrow(
        /transaction timeout|Connection terminated|connection error/,
      );
    } finally {
      await timeoutClient.query('ROLLBACK').catch(() => undefined);
      timeoutClient.release();
    }

    const rows = await app.query(
      'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
      [record.eventId],
    );
    expect(rows.rowCount).toBe(0);
  });
});
