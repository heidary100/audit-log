import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateCursorKeyConfig } from '../../src/config/cursor-key.js';
import { loadEventSchema } from '../../src/validation/event-schema.js';
import { CursorCodec } from '../../src/query/cursor.js';
import { EventQueryService } from '../../src/query/event-query.service.js';
import {
  buildListEventsSql,
  findStoredEvent,
  listEvents,
  resolveEventAnchor,
} from '../../src/query/event-query-repository.js';
import { insertAcceptedEvent } from '../../src/persistence/event-repository.js';
import { PgQueryDatabase } from '../../src/query/sql-database.js';
import { assertStoredEventSchema } from './openapi-schema.js';
import {
  appPool,
  integrationEnabled,
  makeEventRecord,
  migrationPool,
  queryable,
  uuid,
} from './helpers.js';

const enabled = integrationEnabled;

function keys(): CursorCodec {
  return new CursorCodec({
    keys: validateCursorKeyConfig({
      activeKey: Buffer.alloc(32, 11).toString('base64'),
      activeKeyId: 'integration-key',
    }),
    ttlSeconds: 900,
  });
}

function eventIdOf(item: { readonly event: unknown }): string {
  return (item.event as { readonly eventId: string }).eventId;
}

function query(overrides: Record<string, unknown> = {}) {
  return {
    order: 'occurredAt.desc' as const,
    limit: 50,
    cursor: undefined,
    from: undefined,
    to: undefined,
    receivedFrom: undefined,
    receivedTo: undefined,
    category: undefined,
    action: undefined,
    outcome: undefined,
    producerId: undefined,
    sourceProduct: undefined,
    sourceEnvironment: undefined,
    actorType: undefined,
    actorId: undefined,
    entityType: undefined,
    entityId: undefined,
    batchId: undefined,
    requestId: undefined,
    correlationId: undefined,
    ...overrides,
  } as Parameters<typeof listEvents>[1];
}

describe.skipIf(!enabled)('query path against live PostgreSQL', () => {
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

  async function insert(record: Parameters<typeof insertAcceptedEvent>[1]): Promise<void> {
    const outcome = await insertAcceptedEvent(queryable(app), record);
    expect(outcome.class).toBe('accepted');
  }

  async function backdateReceivedAt(eventId: string, secondsAgo: number): Promise<void> {
    await migration.query(
      `UPDATE audit_events SET "receivedAt" = now() - ($2 * interval '1 second') WHERE "eventId" = $1::uuid`,
      [eventId, secondsAgo],
    );
  }

  it('intersects all supported filters and applies inclusive microsecond bounds', async () => {
    const producerId = `producer-${uuid()}`;
    const batchId = uuid();
    const mixed = makeEventRecord({
      producerId,
      occurredAt: '2026-12-05T09:41:00.000001Z',
      category: 'ENTITY',
      action: 'UPDATE',
      outcome: 'SUCCESS',
      sourceProduct: 'admin-console',
      sourceEnvironment: 'production',
      actorType: 'USER',
      actorId: 'user-1',
      entityType: 'integration',
      entityId: 'int-1',
      batchId,
      batchSequence: 0,
      batchTotal: 2,
      requestId: 'req-mixed',
      correlationId: 'corr-mixed',
    });
    const failed = makeEventRecord({
      producerId,
      occurredAt: '2026-12-05T09:41:00.000002Z',
      outcome: 'FAILURE',
      batchId,
      batchSequence: 1,
      batchTotal: 2,
      requestId: 'req-mixed',
      correlationId: 'corr-mixed',
    });
    const auth = makeEventRecord({
      producerId,
      occurredAt: '2026-12-05T09:41:00.000003Z',
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'SUCCESS',
      actorType: 'UNRESOLVED',
      actorId: null,
      entityType: null,
      entityId: null,
      batchId: null,
      batchSequence: null,
      batchTotal: null,
    });
    const later = makeEventRecord({
      producerId,
      occurredAt: '2026-12-05T09:41:00.000004Z',
      batchId,
      batchSequence: 2,
      batchTotal: 3,
      requestId: 'req-mixed',
      correlationId: 'corr-mixed',
    });
    for (const record of [mixed, failed, auth, later]) {
      await insert(record);
    }

    const filtered = await listEvents(
      new PgQueryDatabase(app),
      query({
        producerId,
        category: 'ENTITY',
        action: 'UPDATE',
        outcome: 'SUCCESS',
        actorType: 'USER',
        actorId: 'user-1',
        entityType: 'integration',
        entityId: 'int-1',
        sourceProduct: 'admin-console',
        sourceEnvironment: 'production',
        requestId: 'req-mixed',
        correlationId: 'corr-mixed',
      }),
      30,
      undefined,
    );
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.event).toMatchObject({ eventId: mixed.eventId });

    const exactBound = await listEvents(
      new PgQueryDatabase(app),
      query({
        producerId,
        from: '2026-12-05T09:41:00.000001Z',
        to: '2026-12-05T09:41:00.000001Z',
      }),
      30,
      undefined,
    );
    expect(exactBound.items).toHaveLength(1);
    expect(exactBound.items[0]?.event).toMatchObject({ eventId: mixed.eventId });

    const byBatch = await listEvents(
      new PgQueryDatabase(app),
      query({ batchId }),
      30,
      undefined,
    );
    expect(byBatch.items.map(eventIdOf)).toEqual([
      later.eventId,
      failed.eventId,
      mixed.eventId,
    ]);
  });

  it('walks both orderings once, with deterministic tie-breakers', async () => {
    const producerId = `producer-${uuid()}`;
    const records = [
      makeEventRecord({ producerId, occurredAt: '2026-12-05T09:41:00.000001Z' }),
      makeEventRecord({ producerId, occurredAt: '2026-12-05T09:41:00.000002Z' }),
      makeEventRecord({ producerId, occurredAt: '2026-12-05T09:41:00.000002Z' }),
      makeEventRecord({ producerId, occurredAt: '2026-12-05T09:41:00.000003Z' }),
      makeEventRecord({ producerId, occurredAt: '2026-12-05T09:41:00.000004Z' }),
    ];
    for (const record of records) {
      await insert(record);
    }

    for (const order of ['occurredAt.desc', 'receivedAt.asc'] as const) {
      const seen: string[] = [];
      let anchor: { sortTimestamp: string; id: string } | undefined;
      for (let page = 0; page < 10; page += 1) {
        const result = await listEvents(
          new PgQueryDatabase(app),
          query({ producerId, order, limit: 2 }),
          0,
          anchor,
        );
        seen.push(...result.rows.map((row) => row.eventId));
        if (!result.hasMore) {
          break;
        }
        const last = result.rows[result.rows.length - 1];
        expect(last).toBeDefined();
        const id = await resolveEventAnchor(new PgQueryDatabase(app), last?.eventId as string);
        expect(id).toBeDefined();
        anchor = {
          sortTimestamp:
            order === 'occurredAt.desc'
              ? (last?.occurredAt as string)
              : (last?.receivedAt as string),
          id: id as string,
        };
      }
      expect(seen).toHaveLength(records.length);
      expect(new Set(seen).size).toBe(records.length);
    }
  });

  it('hides rows inside the visibility horizon and returns old rows', async () => {
    const producerId = `producer-${uuid()}`;
    const old = makeEventRecord({
      producerId,
      occurredAt: '2026-12-05T09:41:00.000001Z',
    });
    const recent = makeEventRecord({
      producerId,
      occurredAt: '2026-12-05T09:41:00.000002Z',
    });
    await insert(old);
    await insert(recent);
    await backdateReceivedAt(old.eventId, 60);

    const page = await listEvents(
      new PgQueryDatabase(app),
      query({ producerId, order: 'receivedAt.asc' }),
      30,
      undefined,
    );
    const ids = page.items.map(eventIdOf);
    expect(ids).toContain(old.eventId);
    expect(ids).not.toContain(recent.eventId);
  });

  it('includes a row exactly at the visibility horizon inside the same database snapshot', async () => {
    const client = await app.connect();
    try {
      await client.query('BEGIN');
      const producerId = `producer-${uuid()}`;
      const record = makeEventRecord({
        producerId,
        occurredAt: '2026-12-05T09:41:00.000001Z',
      });
      expect((await insertAcceptedEvent(queryable(client), record)).class).toBe('accepted');
      const page = await listEvents(
        new PgQueryDatabase(client),
        query({ producerId, order: 'receivedAt.asc' }),
        0,
        undefined,
      );
      expect(page.items.map(eventIdOf)).toContain(record.eventId);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });

  it('returns detail with redaction metadata, 404 semantics and no internal id', async () => {
    const event = JSON.parse(
      readFileSync(resolve(process.cwd(), 'test/support/fixtures/valid-event.json'), 'utf8'),
    ) as Record<string, unknown> & {
      eventId: string;
      change: { after: Record<string, unknown> };
      metadata: Record<string, unknown>;
    };
    event.eventId = uuid();
    event.change.after['password'] = '[REDACTED]';
    event.metadata['token'] = '[REDACTED]';
    const record = makeEventRecord({
      eventId: event.eventId,
      producerId: `producer-${uuid()}`,
      event: event as never,
      redactedPaths: ['/change/after/password', '/metadata/token'],
      occurredAt: '2026-12-07T10:00:00.000000Z',
      sourceProduct: 'admin-console',
      sourceEnvironment: 'development',
    });
    await insert(record);

    const found = await findStoredEvent(new PgQueryDatabase(app), record.eventId);
    expect(found).toMatchObject({
      producerId: record.producerId,
      redactionApplied: true,
      redactedPaths: ['/change/after/password', '/metadata/token'],
    });
    expect(Object.keys(found as object).sort()).toEqual([
      'event',
      'producerId',
      'receivedAt',
      'redactedPaths',
      'redactionApplied',
    ]);
    expect(loadEventSchema().validate(found?.event).valid).toBe(true);
    assertStoredEventSchema(found);
    expect(found).not.toHaveProperty('id');

    await expect(findStoredEvent(new PgQueryDatabase(app), uuid())).resolves.toBeUndefined();
  });

  it('does not mutate either table and reads no identifier filter', async () => {
    const countsBefore = await app.query<{ events: number; rejections: number }>(
      `SELECT
         (SELECT count(*)::int FROM audit_events) AS events,
         (SELECT count(*)::int FROM ingestion_rejections) AS rejections`,
    );
    const producerId = `producer-${uuid()}`;
    await insert(makeEventRecord({ producerId }));
    await listEvents(new PgQueryDatabase(app), query({ producerId }), 30, undefined);
    await findStoredEvent(new PgQueryDatabase(app), uuid());
    const countsAfter = await app.query<{ events: number; rejections: number }>(
      `SELECT
         (SELECT count(*)::int FROM audit_events) AS events,
         (SELECT count(*)::int FROM ingestion_rejections) AS rejections`,
    );
    expect(countsAfter.rows[0]?.events).toBe((countsBefore.rows[0]?.events as number) + 1);
    expect(countsAfter.rows[0]?.rejections).toBe(countsBefore.rows[0]?.rejections);

    const { sql } = buildListEventsSql(query(), 30, undefined);
    expect(sql).not.toContain('actorIdentifier');
    expect(sql).not.toContain('actorIdentifierHmac');
  });

  it('paginates through the real service and cursor with stable results', async () => {
    const producerId = `producer-${uuid()}`;
    const records = Array.from({ length: 5 }, (_, index) =>
      makeEventRecord({
        producerId,
        occurredAt: `2026-12-05T09:41:0${index}.000000Z`,
      }),
    );
    for (const record of records) {
      await insert(record);
    }

    const service = new EventQueryService(new PgQueryDatabase(app), keys(), {
      visibilityLagSeconds: 0,
    });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const result = await service.list(
        query({ producerId, order: 'receivedAt.asc', limit: 2, cursor }),
      );
      seen.push(...result.items.map(eventIdOf));
      if (result.nextCursor === null) {
        break;
      }
      cursor = result.nextCursor;
    }
    expect(seen).toHaveLength(records.length);
    expect(new Set(seen).size).toBe(records.length);
  });
});
