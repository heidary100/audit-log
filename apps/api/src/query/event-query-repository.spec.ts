import { describe, expect, it } from 'vitest';
import {
  buildListEventsSql,
  findStoredEvent,
  listEvents,
  mapEnvelope,
  resolveEventAnchor,
} from './event-query-repository.js';
import type { ListEventsQuery } from './query-params.js';
import { sqlParts, type QueryDatabase } from './sql-database.js';

const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';

function query(overrides: Partial<ListEventsQuery> = {}): ListEventsQuery {
  return {
    order: 'occurredAt.desc',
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
  };
}

const full = query({
  order: 'receivedAt.asc',
  from: '2026-12-05T09:41:00.000001Z',
  to: '2026-12-05T09:42:00.000001Z',
  receivedFrom: '2026-12-05T09:41:00.000002Z',
  receivedTo: '2026-12-05T09:42:00.000002Z',
  category: 'ENTITY',
  action: 'UPDATE',
  outcome: 'SUCCESS',
  producerId: 'admin-console',
  sourceProduct: 'admin-console',
  sourceEnvironment: 'production',
  actorType: 'USER',
  actorId: 'user-1',
  entityType: 'integration',
  entityId: 'int-7',
  batchId: UUID,
  requestId: 'req-1',
  correlationId: 'corr-1',
  limit: 200,
});

const row = {
  eventId: UUID,
  producerId: 'admin-console',
  receivedAt: '2026-12-05T09:41:00.123456Z',
  occurredAt: '2026-12-05T09:40:00.000001Z',
  redactedPaths: ['/change/after/apiKey'],
  event: { eventId: UUID, schemaVersion: '1.0' },
};

function fakeDb(
  handler: (text: string, values: unknown[]) => Promise<unknown[]>,
): QueryDatabase {
  return {
    async query<Row>(query: Parameters<QueryDatabase['query']>[0]): Promise<Row[]> {
      const { text, values } = sqlParts(query);
      return (await handler(text, values)) as Row[];
    },
  };
}

function parts(overrides: Partial<ListEventsQuery> = {}, lag = 30, anchor?: Parameters<typeof buildListEventsSql>[2]) {
  return sqlParts(buildListEventsSql(query(overrides), lag, anchor));
}

describe('buildListEventsSql', () => {
  it('builds the default occurredAt.desc query with no filters and no horizon', () => {
    const { text: sql, values } = parts();
    expect(sql).toContain('"occurredAt" IS NOT NULL');
    expect(sql).not.toContain('now() -');
    expect(sql).toContain('ORDER BY "occurredAt" DESC, id DESC');
    expect(sql).toContain('LIMIT $1');
    expect(values).toEqual([51]);
    expect(sql).not.toMatch(/actorIdentifier/);
  });

  it('adds every filtered AND predicate with bound parameters', () => {
    const { text: sql, values } = parts(full);
    for (const fragment of [
      '"occurredAt" >= $1::timestamptz',
      '"occurredAt" <= $2::timestamptz',
      '"receivedAt" >= $3::timestamptz',
      '"receivedAt" <= $4::timestamptz',
      '"category" = $5::"EventCategory"',
      '"action" = $6::"EventAction"',
      '"outcome" = $7::"EventOutcome"',
      '"producerId" = $8',
      '"sourceProduct" = $9',
      '"sourceEnvironment" = $10::"SourceEnvironment"',
      '"actorType" = $11::"ActorType"',
      '"actorId" = $12',
      '"entityType" = $13',
      '"entityId" = $14',
      '"batchId" = $15::uuid',
      '"requestId" = $16',
      '"correlationId" = $17',
      '"receivedAt" <= now() - ($18 * interval \'1 second\')',
      'ORDER BY "receivedAt" ASC, id ASC',
      'LIMIT $19',
    ]) {
      expect(sql).toContain(fragment);
    }
    expect(values).toEqual([
      full.from,
      full.to,
      full.receivedFrom,
      full.receivedTo,
      'ENTITY',
      'UPDATE',
      'SUCCESS',
      'admin-console',
      'admin-console',
      'production',
      'USER',
      'user-1',
      'integration',
      'int-7',
      UUID,
      'req-1',
      'corr-1',
      30,
      201,
    ]);
    expect(sql).not.toContain('applyKey');
    expect(sql).not.toContain('actorIdentifier');
  });

  it.each(['occurredAt.desc', 'receivedAt.asc'] as const)(
    'adds the %s keyset predicate with the exact timestamp and bound id',
    (order) => {
      const { text: sql, values } = parts({ order }, 30, {
        sortTimestamp: '2026-12-05T09:41:00.123456Z',
        id: '42',
      });
      if (order === 'occurredAt.desc') {
        expect(sql).toContain(
          '("occurredAt" < $1::timestamptz OR ("occurredAt" = $2::timestamptz AND id < $3::bigint))',
        );
        expect(sql).not.toContain('now() -');
      } else {
        expect(sql).toContain(
          '("receivedAt" > $2::timestamptz OR ("receivedAt" = $3::timestamptz AND id > $4::bigint))',
        );
        expect(sql).toContain('now() - ($1 * interval \'1 second\')');
      }
      expect(values).toContain('2026-12-05T09:41:00.123456Z');
      expect(values).toContain('42');
    },
  );

  it('uses exact microsecond projection text and never selects the internal id', () => {
    const { text: sql } = parts();
    expect(sql).toContain(
      `to_char("receivedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    );
    const projection = sql.slice(0, sql.indexOf('FROM audit_events'));
    expect(projection).not.toMatch(/\bid\b/);
  });
});

describe('listEvents', () => {
  it('returns at most limit items and reports a further row', async () => {
    const db = fakeDb(async () => [row, row, row]);
    const result = await listEvents(db, query({ limit: 2 }), 30, undefined);
    expect(result.items).toHaveLength(2);
    expect(result.hasMore).toBe(true);
    expect(result.rows).toHaveLength(2);
  });

  it('returns a complete last page', async () => {
    const db = fakeDb(async () => [row]);
    const result = await listEvents(db, query({ limit: 2 }), 30, undefined);
    expect(result.items).toHaveLength(1);
    expect(result.hasMore).toBe(false);
  });
});

describe('mapEnvelope / detail / anchor', () => {
  it('derives redactionApplied from the stored paths and omits the internal id', () => {
    expect(mapEnvelope(row)).toEqual({
      receivedAt: row.receivedAt,
      producerId: row.producerId,
      redactionApplied: true,
      redactedPaths: ['/change/after/apiKey'],
      event: row.event,
    });
    expect(mapEnvelope({ ...row, redactedPaths: [] })).toMatchObject({
      redactionApplied: false,
      redactedPaths: [],
    });
  });

  it('finds a stored event by canonical eventId or returns undefined', async () => {
    const present = fakeDb(async () => [row]);
    await expect(findStoredEvent(present, UUID)).resolves.toMatchObject({
      producerId: 'admin-console',
      redactionApplied: true,
    });
    const absent = fakeDb(async () => []);
    await expect(findStoredEvent(absent, UUID)).resolves.toBeUndefined();
  });

  it('resolves the public anchor and returns undefined for a missing anchor', async () => {
    const calls: { text: string; values?: unknown[] }[] = [];
    const present = fakeDb(async (text, values) => {
      calls.push({ text, values });
      return [{ id: '42' }];
    });
    await expect(resolveEventAnchor(present, UUID)).resolves.toBe('42');
    expect(calls[0]?.text).toContain('"eventId" = $1::uuid');
    expect(calls[0]?.values).toEqual([UUID]);

    const absent = fakeDb(async () => []);
    await expect(resolveEventAnchor(absent, UUID)).resolves.toBeUndefined();
  });

  it('applies allowedProducerIds scope filters across list, anchor, and detail queries', async () => {
    const { text: listSql, values: listValues } = sqlParts(
      buildListEventsSql(query(), 30, undefined, ['pilot-a', 'pilot-b']),
    );
    expect(listSql).toContain('"producerId" IN ($1,$2)');
    expect(listValues).toEqual(['pilot-a', 'pilot-b', 51]);

    const { text: emptyScopeSql } = sqlParts(buildListEventsSql(query(), 30, undefined, []));
    expect(emptyScopeSql).toContain('FALSE');

    const anchorCalls: { text: string; values: unknown[] }[] = [];
    await resolveEventAnchor(
      fakeDb(async (text, values) => {
        anchorCalls.push({ text, values });
        return [{ id: '99' }];
      }),
      UUID,
      ['pilot-a'],
    );
    expect(anchorCalls[0]?.text).toContain('"producerId" IN ($2)');
    expect(anchorCalls[0]?.values).toEqual([UUID, 'pilot-a']);

    const detailCalls: { text: string; values: unknown[] }[] = [];
    await findStoredEvent(
      fakeDb(async (text, values) => {
        detailCalls.push({ text, values });
        return [];
      }),
      UUID,
      ['pilot-a'],
    );
    expect(detailCalls[0]?.text).toContain('"producerId" IN ($2)');
    expect(detailCalls[0]?.values).toEqual([UUID, 'pilot-a']);
  });
});
