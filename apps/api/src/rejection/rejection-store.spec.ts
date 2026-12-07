import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from '../persistence/queryable.js';
import { RejectionBudgetService } from './budget-service.js';
import type { RejectionSource } from './rejection-builder.js';
import { persistRejection } from './rejection-store.js';

const source: RejectionSource = {
  reason: 'SCHEMA_VIOLATION',
  rawBody: new TextEncoder().encode('{"password":"x"}'),
  parsed: { password: 'x' },
  brokerUserId: 'audit-producer-dev',
  amqpMessageId: 'm-1',
};

function budget(): RejectionBudgetService {
  return new RejectionBudgetService(
    {
      maxRows: 10,
      maxBytes: 1000,
      writeRatePerSecond: 10,
      alertRatio: 0.5,
      reseedIntervalSeconds: 60,
    },
    { now: () => 1000 },
  );
}

function dbReturning(
  insertRows: { id: string; receivedAt: Date }[],
  selectRows: { id: string; receivedAt: Date }[] = [],
): Queryable {
  return {
    query: vi.fn(async (text: string) => {
      if (text.includes('INSERT INTO ingestion_rejections')) {
        return { rows: insertRows, rowCount: insertRows.length };
      }
      return { rows: selectRows, rowCount: selectRows.length };
    }) as unknown as Queryable['query'],
  };
}

describe('persistRejection', () => {
  it('increments the budget once for a newly stored row', async () => {
    const service = budget();
    const db = dbReturning([{ id: '1', receivedAt: new Date('2026-12-07T00:00:00Z') }]);
    const outcome = await persistRejection(db, service, source);

    expect(outcome.class).toBe('stored');
    expect(service.rowCount).toBe(1);
    expect(service.byteCount).toBe(source.rawBody.byteLength);
    expect(JSON.stringify(outcome)).not.toContain('bodySha256');
    expect(JSON.stringify(outcome)).not.toContain('rejectionKey');
  });

  it('counts cumulative original raw rejected-body bytes, not physical DB bytes', async () => {
    const service = budget();
    const parsedSource: RejectionSource = {
      ...source,
      parsed: { password: 'secret', nested: { list: [1, 2, 3] } },
    };
    const parsedBody = Buffer.from(JSON.stringify(parsedSource.parsed), 'utf8');
    const parsedDb = dbReturning([{ id: '1', receivedAt: new Date('2026-12-07T00:00:00Z') }]);
    await persistRejection(parsedDb, service, { ...parsedSource, rawBody: parsedBody });
    expect(service.rowCount).toBe(1);
    expect(service.byteCount).toBe(parsedBody.byteLength);

    const hashOnly = budget();
    const hashOnlyBody = Buffer.from('{not-json', 'utf8');
    const hashOnlyDb = dbReturning([{ id: '2', receivedAt: new Date('2026-12-07T00:00:00Z') }]);
    await persistRejection(hashOnlyDb, hashOnly, {
      reason: 'MALFORMED_JSON',
      rawBody: hashOnlyBody,
      brokerUserId: 'audit-producer-dev',
      amqpMessageId: 'm-hash',
    });
    expect(hashOnly.rowCount).toBe(1);
    expect(hashOnly.byteCount).toBe(hashOnlyBody.byteLength);
  });

  it('does not increment the budget for a confirmed duplicate', async () => {
    const service = budget();
    const db = dbReturning([], [{ id: '1', receivedAt: new Date('2026-12-07T00:00:00Z') }]);
    const outcome = await persistRejection(db, service, source);

    expect(outcome).toEqual({
      class: 'duplicate',
      id: '1',
      receivedAt: new Date('2026-12-07T00:00:00Z'),
    });
    expect(service.rowCount).toBe(0);
    expect(service.byteCount).toBe(0);
  });

  it('returns budget_paused without inserting when the hard limit is reached', async () => {
    const service = budget();
    service.seed({ rows: 10, bytes: 0 });
    const db = dbReturning([{ id: '1', receivedAt: new Date() }]);
    const outcome = await persistRejection(db, service, source);

    expect(outcome).toEqual({
      class: 'budget_paused',
      decision: { kind: 'hard_limit', limit: 'rows' },
    });
    expect(db.query).not.toHaveBeenCalled();
    expect(service.rowCount).toBe(10);
  });

  it('returns budget_paused without inserting for a rate-limited write', async () => {
    const service = new RejectionBudgetService(
      {
        maxRows: 100,
        maxBytes: 1000,
        writeRatePerSecond: 1,
        alertRatio: 0.5,
        reseedIntervalSeconds: 60,
      },
      { now: () => 1000 },
    );
    service.recordStored(1);
    const db = dbReturning([{ id: '1', receivedAt: new Date() }]);
    const outcome = await persistRejection(db, service, source);

    expect(outcome).toEqual({
      class: 'budget_paused',
      decision: { kind: 'rate_limited', waitMs: 1000 },
    });
    expect(db.query).not.toHaveBeenCalled();
    expect(service.rowCount).toBe(1);
  });

  it.each([
    ['transient', { class: 'transient_failure', cause: '40001' }],
    ['dependency', { class: 'dependency_unavailable', cause: '08006' }],
  ])('maps a %s insert failure to a non-acknowledgeable outcome', async (_label, expected) => {
    const service = budget();
    const db: Queryable = {
      query: vi.fn(async () => {
        throw { code: expected.cause };
      }) as unknown as Queryable['query'],
    };
    expect(await persistRejection(db, service, source)).toEqual(expected);
    expect(service.rowCount).toBe(0);
  });
});
