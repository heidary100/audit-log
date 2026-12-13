import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from './queryable.js';
import {
  BATCH_POSITION_CONSTRAINT,
  BATCH_FIELDS_CHECK,
  BATCH_SEQUENCE_CHECK,
  EVENT_ID_CONSTRAINT,
  insertAcceptedEvent,
  type AcceptedEventRecord,
} from './event-repository.js';

const contentHash = Buffer.alloc(32, 1);
const otherHash = Buffer.alloc(32, 2);

const record: AcceptedEventRecord = {
  eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
  producerId: 'admin-console-dev',
  contentHash,
  schemaVersion: '1.0',
  event: { eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10' },
  redactedPaths: ['/metadata/token'],
  occurredAt: '2026-12-05T09:41:00.000000Z',
  category: 'ENTITY',
  action: 'UPDATE',
  outcome: 'SUCCESS',
  sourceProduct: 'admin-console',
  sourceEnvironment: 'development',
  actorType: 'USER',
  actorId: 'user-1',
  actorIdentifier: 'j.doe',
  entityType: 'user',
  entityId: 'entity-1',
  requestId: 'req-1',
  correlationId: 'corr-1',
  batchId: null,
  batchSequence: null,
  batchTotal: null,
};

function fakeDb(handler: (text: string) => Promise<unknown>): Queryable {
  return { query: vi.fn(handler) as unknown as Queryable['query'] };
}

function insertedRow(): { rows: { id: string; receivedAt: Date }[]; rowCount: number } {
  return { rows: [{ id: '42', receivedAt: new Date('2026-12-07T00:00:00Z') }], rowCount: 1 };
}

function existingRow(overrides: Partial<{ producerId: string; contentHash: Buffer }> = {}) {
  return {
    rows: [
      {
        eventId: record.eventId,
        producerId: overrides.producerId ?? record.producerId,
        contentHash: overrides.contentHash ?? contentHash,
      },
    ],
    rowCount: 1,
  };
}

describe('insertAcceptedEvent', () => {
  it('accepts a newly inserted row with database-assigned receivedAt', async () => {
    const db = fakeDb(async () => insertedRow());
    const outcome = await insertAcceptedEvent(db, record);
    expect(outcome).toEqual({
      class: 'accepted',
      id: '42',
      receivedAt: new Date('2026-12-07T00:00:00Z'),
    });
  });

  it('passes the documented projection and hash values to the insert', async () => {
    const db = fakeDb(async () => insertedRow());
    await insertAcceptedEvent(db, record);
    const [text, values] = (db.query as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      unknown[],
    ];
    expect(text).toContain('ON CONFLICT ("eventId") DO NOTHING');
    expect(text).toContain('RETURNING id::text AS id, "receivedAt"');
    expect(text).toContain('$15, NULL, $16');
    expect(values).toHaveLength(22);
    expect(values[2]).toBe(contentHash);
    expect(values[5]).toEqual(['/metadata/token']);
    expect(values[9]).toBe('SUCCESS');
    expect(values[19]).toBeNull();
  });

  it('classifies a same-producer, same-hash no-row result as a duplicate', async () => {
    const db = fakeDb(async (text) =>
      text.includes('INSERT INTO audit_events') ? { rows: [], rowCount: 0 } : existingRow(),
    );
    expect(await insertAcceptedEvent(db, record)).toEqual({ class: 'duplicate' });
  });

  it.each([
    ['a different content hash', existingRow({ contentHash: otherHash })],
    ['a different producer', existingRow({ producerId: 'other-producer' })],
  ])('classifies %s as CONFLICTING_EVENT_ID', async (_label, existing) => {
    const db = fakeDb(async (text) =>
      text.includes('INSERT INTO audit_events') ? { rows: [], rowCount: 0 } : existing,
    );
    expect(await insertAcceptedEvent(db, record)).toEqual({
      class: 'rejected',
      reason: 'CONFLICTING_EVENT_ID',
    });
  });

  it('fails closed when no existing row can be read after a conflict', async () => {
    const db = fakeDb(async (text) =>
      text.includes('INSERT INTO audit_events') ? { rows: [], rowCount: 0 } : { rows: [], rowCount: 0 },
    );
    expect(await insertAcceptedEvent(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: 'event row not found after conflict',
    });
  });

  it.each([
    ['duplicate', existingRow(), { class: 'duplicate' }],
    [
      'conflict',
      existingRow({ contentHash: otherHash }),
      { class: 'rejected', reason: 'CONFLICTING_EVENT_ID' },
    ],
    [
      'duplicate batch sequence',
      { rows: [], rowCount: 0 },
      { class: 'rejected', reason: 'DUPLICATE_BATCH_SEQUENCE' },
    ],
  ])('performs the R-06 re-check and returns %s', async (_label, existing, expected) => {
    let insertAttempted = false;
    const db = fakeDb(async (text) => {
      if (text.includes('INSERT INTO audit_events')) {
        insertAttempted = true;
        throw { code: '23505', constraint: BATCH_POSITION_CONSTRAINT };
      }
      return existing;
    });
    expect(await insertAcceptedEvent(db, record)).toEqual(expected);
    expect(insertAttempted).toBe(true);
  });

  it.each([BATCH_SEQUENCE_CHECK, BATCH_FIELDS_CHECK])(
    'maps the %s violation to BATCH_SEQUENCE_OUT_OF_RANGE',
    async (constraint) => {
      const db = fakeDb(async () => {
        throw { code: '23514', constraint };
      });
      expect(await insertAcceptedEvent(db, record)).toEqual({
        class: 'rejected',
        reason: 'BATCH_SEQUENCE_OUT_OF_RANGE',
      });
    },
  );

  it('re-reads on an eventId unique violation', async () => {
    const db = fakeDb(async (text) => {
      if (text.includes('INSERT INTO audit_events')) {
        throw { code: '23505', constraint: EVENT_ID_CONSTRAINT };
      }
      return existingRow();
    });
    expect(await insertAcceptedEvent(db, record)).toEqual({ class: 'duplicate' });
  });

  it('returns dependency_unavailable when the eventId confirmation query fails', async () => {
    const db = fakeDb(async (text) => {
      if (text.includes('INSERT INTO audit_events')) {
        throw { code: '23505', constraint: EVENT_ID_CONSTRAINT };
      }
      throw { code: '08006' };
    });
    expect(await insertAcceptedEvent(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: '08006',
    });
  });

  it('returns dependency_unavailable when the batch-position confirmation query fails', async () => {
    const db = fakeDb(async (text) => {
      if (text.includes('INSERT INTO audit_events')) {
        throw { code: '23505', constraint: BATCH_POSITION_CONSTRAINT };
      }
      throw new Error('socket closed');
    });
    expect(await insertAcceptedEvent(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: 'unknown database error',
    });
  });

  it.each([
    ['40001', { class: 'transient_failure', cause: '40001' }],
    ['40P01', { class: 'transient_failure', cause: '40P01' }],
    ['57014', { class: 'transient_failure', cause: '57014' }],
    ['08006', { class: 'dependency_unavailable', cause: '08006' }],
    ['42501', { class: 'dependency_unavailable', cause: '42501' }],
    ['57P01', { class: 'dependency_unavailable', cause: '57P01' }],
    ['57P02', { class: 'dependency_unavailable', cause: '57P02' }],
    ['57P03', { class: 'dependency_unavailable', cause: '57P03' }],
    ['23505', { class: 'dependency_unavailable', cause: '23505' }],
    ['23514', { class: 'dependency_unavailable', cause: '23514' }],
  ])('maps SQLSTATE %s', async (code, expected) => {
    const db = fakeDb(async () => {
      throw { code };
    });
    expect(await insertAcceptedEvent(db, record)).toEqual(expected);
  });

  it('fails closed for a non-database error', async () => {
    const db = fakeDb(async () => {
      throw new Error('socket closed without a code');
    });
    expect(await insertAcceptedEvent(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: 'unknown database error',
    });
  });
});
