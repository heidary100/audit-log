import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { sqlParts, type QueryDatabase } from './sql-database.js';
import { validateCursorKeyConfig } from '../config/cursor-key.js';
import { CursorCodec } from './cursor.js';
import { EventQueryService } from './event-query.service.js';
import type { ListEventsQuery } from './query-params.js';

const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';
const SECOND_UUID = '8b2d5c9f-3e0a-4f7b-8c4d-6e8f0a1b2c3d';

function query(overrides: Partial<ListEventsQuery> = {}): ListEventsQuery {
  return {
    order: 'occurredAt.desc',
    limit: 1,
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

function row(eventId: string) {
  return {
    eventId,
    producerId: 'admin-console',
    receivedAt: '2026-12-05T09:41:00.000000Z',
    occurredAt: '2026-12-05T09:40:00.000000Z',
    redactedPaths: [],
    event: { eventId, schemaVersion: '1.0' },
  };
}

function codec(ttlSeconds = 900): CursorCodec {
  return new CursorCodec({
    keys: validateCursorKeyConfig({
      activeKey: Buffer.alloc(32, 5).toString('base64'),
      activeKeyId: 'service-key',
    }),
    ttlSeconds,
    clock: { now: () => 1_700_000_000_000 },
  });
}

function database(
  rows: unknown[],
  anchor: unknown[] = [{ id: '42' }],
  detailRows: unknown[] = [],
): QueryDatabase & { calls: { text: string; values: unknown[] }[] } {
  const calls: { text: string; values: unknown[] }[] = [];
  return {
    calls,
    async query<Row>(query: Parameters<QueryDatabase['query']>[0]): Promise<Row[]> {
      const { text, values } = sqlParts(query);
      calls.push({ text, values });
      if (text.includes('SELECT id::text')) {
        return anchor as Row[];
      }
      if (text.includes('"eventId" = $1::uuid')) {
        return detailRows as Row[];
      }
      return rows as Row[];
    },
  };
}

describe('EventQueryService', () => {
  it('returns a last page with no cursor', async () => {
    const service = new EventQueryService(database([row(UUID)]), codec(), {
      visibilityLagSeconds: 30,
    });
    await expect(service.list(query())).resolves.toMatchObject({
      items: [{ producerId: 'admin-console', redactionApplied: false }],
      nextCursor: null,
    });
  });

  it('issues a next cursor from the last returned row when a further row exists', async () => {
    const service = new EventQueryService(
      database([row(UUID), row(SECOND_UUID)]),
      codec(),
      { visibilityLagSeconds: 30 },
    );
    const page = await service.list(query({ limit: 1 }));
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).not.toBeNull();
    expect(
      codec().verify(page.nextCursor as string, query({ limit: 1 })),
    ).toEqual({ eventId: UUID, sortTimestamp: '2026-12-05T09:40:00.000000Z' });
  });

  it('uses the receivedAt sort value for a receivedAt.asc next cursor', async () => {
    const service = new EventQueryService(
      database([row(UUID), row(SECOND_UUID)]),
      codec(),
      { visibilityLagSeconds: 30 },
    );
    const receivedAsc = query({ order: 'receivedAt.asc', limit: 1 });
    const page = await service.list(receivedAsc);
    expect(
      codec().verify(page.nextCursor as string, receivedAsc),
    ).toEqual({ eventId: UUID, sortTimestamp: '2026-12-05T09:41:00.000000Z' });
  });

  it('resolves a cursor anchor server-side before querying', async () => {
    const db = database([row(SECOND_UUID)]);
    const first = codec().issue(query(), '2026-12-05T09:40:00.000000Z', UUID);
    const service = new EventQueryService(db, codec(), { visibilityLagSeconds: 30 });
    const page = await service.list(query({ cursor: first }));

    expect(page.items).toHaveLength(1);
    expect(db.calls[0]?.text).toContain('SELECT id::text');
    expect(db.calls[0]?.values).toEqual([UUID]);
    expect(db.calls[1]?.text).toContain('id <');
  });

  it('rejects a cursor whose anchor no longer exists', async () => {
    const first = codec().issue(query(), '2026-12-05T09:40:00.000000Z', UUID);
    const service = new EventQueryService(database([], []), codec(), {
      visibilityLagSeconds: 30,
    });
    await expect(service.list(query({ cursor: first }))).rejects.toMatchObject({ status: 400 });
  });

  it('returns a stored event envelope or a 404 problem', async () => {
    const present = new EventQueryService(database([], [], [row(UUID)]), codec(), {
      visibilityLagSeconds: 30,
    });
    await expect(present.get(UUID)).resolves.toMatchObject({ producerId: 'admin-console' });

    const absent = new EventQueryService(database([], [], []), codec(), {
      visibilityLagSeconds: 30,
    });
    await expect(absent.get(UUID)).rejects.toMatchObject({ status: 404 });
  });

  it('maps a database dependency failure to a 503 problem and rethrows unexpected errors', async () => {
    const unavailable: QueryDatabase = {
      async query() {
        throw { code: '08006' };
      },
    };
    const service = new EventQueryService(unavailable, codec(), { visibilityLagSeconds: 30 });
    await expect(service.list(query())).rejects.toMatchObject({ status: 503 });
    await expect(service.get(UUID)).rejects.toMatchObject({ status: 503 });

    const unexpected: QueryDatabase = {
      async query() {
        throw new Error('unexpected');
      },
    };
    await expect(
      new EventQueryService(unexpected, codec(), { visibilityLagSeconds: 30 }).list(query()),
    ).rejects.toThrow('unexpected');
  });

  it('enforces scoped producerIds across list, cursor, and detail queries', async () => {
    const db = database([row(UUID), row(SECOND_UUID)], [{ id: '42' }], [row(UUID)]);
    const service = new EventQueryService(db, codec(), { visibilityLagSeconds: 30 });
    const scoped = { mode: 'scoped', allowedProducerIds: ['pilot-a'] } as const;

    await expect(
      service.list(query({ producerId: 'pilot-b' }), scoped),
    ).rejects.toMatchObject({ status: 403 });

    const page = await service.list(query({ producerId: 'pilot-a', limit: 1 }), scoped);
    expect(page.nextCursor).not.toBeNull();
    expect(db.calls[0]?.text).toContain('"producerId" IN ($2)');

    await expect(
      service.list(query({ producerId: 'pilot-a', cursor: page.nextCursor as string }), {
        mode: 'scoped',
        allowedProducerIds: ['pilot-b'],
      }),
    ).rejects.toMatchObject({ status: 403 });

    const pageUnfiltered = await service.list(query({ limit: 1 }), scoped);
    await expect(
      service.list(query({ cursor: pageUnfiltered.nextCursor as string }), {
        mode: 'scoped',
        allowedProducerIds: ['pilot-b'],
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      service.list(query({ producerId: 'pilot-a', cursor: page.nextCursor as string }), scoped),
    ).resolves.toBeDefined();

    await service.get(UUID, scoped);
    expect(db.calls.at(-1)?.text).toContain('"producerId" IN ($2)');

    const failClosed = new EventQueryService(db, codec(), {
      visibilityLagSeconds: 30,
      requireExplicitScope: true,
    });
    await expect(failClosed.list(query())).rejects.toMatchObject({ status: 403 });
    await expect(failClosed.get(UUID)).rejects.toMatchObject({ status: 403 });
    await expect(
      failClosed.list(query(), { mode: 'global' }),
    ).resolves.toBeDefined();
  });
});
