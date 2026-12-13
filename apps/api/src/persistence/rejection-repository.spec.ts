import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { Queryable } from './queryable.js';
import {
  MISSING_COMPONENT_TAG,
  PRESENT_COMPONENT_TAG,
  REJECTION_KEY_CONSTRAINT,
  REJECTION_KEY_DOMAIN,
  buildRejectionKeyInput,
  computeRejectionKey,
  insertRejection,
  type RejectionRecord,
} from './rejection-repository.js';

const digest = Buffer.alloc(32, 0xab);

function readLength(buffer: Buffer, offset: number): number {
  return buffer.readUInt32BE(offset);
}

describe('buildRejectionKeyInput', () => {
  it('uses the fixed domain, tags, big-endian lengths and raw digest', () => {
    const input = buildRejectionKeyInput({
      principal: 'alice',
      messageId: 'm-1',
      rawBodySha256: digest,
    });

    expect(input.subarray(0, REJECTION_KEY_DOMAIN.length)).toEqual(REJECTION_KEY_DOMAIN);
    let offset = REJECTION_KEY_DOMAIN.length;
    expect(input[offset]).toBe(PRESENT_COMPONENT_TAG);
    expect(readLength(input, offset + 1)).toBe(5);
    expect(input.subarray(offset + 5, offset + 10).toString('utf8')).toBe('alice');
    offset += 10;
    expect(input[offset]).toBe(PRESENT_COMPONENT_TAG);
    expect(readLength(input, offset + 1)).toBe(3);
    expect(input.subarray(offset + 5, offset + 8).toString('utf8')).toBe('m-1');
    expect(input.subarray(input.length - 32)).toEqual(digest);
  });

  it('uses the 0x02 missing tags for absent principal and message ID', () => {
    const input = buildRejectionKeyInput({ rawBodySha256: digest });
    expect(input.subarray(REJECTION_KEY_DOMAIN.length)).toEqual(
      Buffer.concat([Buffer.from([MISSING_COMPONENT_TAG, MISSING_COMPONENT_TAG]), digest]),
    );
  });

  it('encodes an empty present string as 0x01 with a zero length', () => {
    const input = buildRejectionKeyInput({
      principal: '',
      messageId: '',
      rawBodySha256: digest,
    });
    let offset = REJECTION_KEY_DOMAIN.length;
    for (let index = 0; index < 2; index += 1) {
      expect(input[offset]).toBe(PRESENT_COMPONENT_TAG);
      expect(readLength(input, offset + 1)).toBe(0);
      offset += 5;
    }
  });

  it('uses the UTF-8 byte length for multi-byte strings', () => {
    const input = buildRejectionKeyInput({
      principal: 'é',
      messageId: '😀',
      rawBodySha256: digest,
    });
    let offset = REJECTION_KEY_DOMAIN.length;
    expect(readLength(input, offset + 1)).toBe(2);
    offset += 5 + 2;
    expect(readLength(input, offset + 1)).toBe(4);
  });

  it('uses the byte length for long values', () => {
    const principal = 'x'.repeat(300);
    const input = buildRejectionKeyInput({ principal, rawBodySha256: digest });
    expect(readLength(input, REJECTION_KEY_DOMAIN.length + 1)).toBe(300);
  });

  it('keeps ambiguous-looking field boundaries distinct', () => {
    const first = buildRejectionKeyInput({
      principal: 'ab',
      messageId: 'c',
      rawBodySha256: digest,
    });
    const second = buildRejectionKeyInput({
      principal: 'a',
      messageId: 'bc',
      rawBodySha256: digest,
    });
    expect(first.equals(second)).toBe(false);
  });

  it('rejects a non-32-byte raw digest', () => {
    expect(() =>
      buildRejectionKeyInput({ rawBodySha256: Buffer.alloc(31) }),
    ).toThrow(/exactly 32 bytes/);
  });

  it('hashes the key input with SHA-256', () => {
    const input = { principal: 'alice', messageId: 'm-1', rawBodySha256: digest };
    expect(computeRejectionKey(input)).toEqual(
      createHash('sha256').update(buildRejectionKeyInput(input)).digest(),
    );
  });
});

function fakeDb(handler: (text: string) => Promise<unknown>): Queryable {
  return { query: vi.fn(handler) as unknown as Queryable['query'] };
}

const bodySha256 = Buffer.alloc(32, 7);
const rejectionKey = computeRejectionKey({
  principal: 'audit-producer-dev',
  messageId: 'm-1',
  rawBodySha256: bodySha256,
});

const record: RejectionRecord = {
  reason: 'SCHEMA_VIOLATION',
  detail: '/change/after/password type',
  producerId: 'admin-console-dev',
  brokerUserId: 'audit-producer-dev',
  amqpMessageId: 'm-1',
  eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
  batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
  bodySha256,
  bodySize: 123,
  redactedPayload: { password: '[REDACTED]' },
  rejectionKey,
};

function storedRow(): { rows: { id: string; receivedAt: Date }[]; rowCount: number } {
  return { rows: [{ id: '7', receivedAt: new Date('2026-12-07T00:00:00Z') }], rowCount: 1 };
}

describe('insertRejection', () => {
  it('stores a new rejection and returns its durable id/receivedAt', async () => {
    const db = fakeDb(async () => storedRow());
    expect(await insertRejection(db, record)).toEqual({
      class: 'stored',
      id: '7',
      receivedAt: new Date('2026-12-07T00:00:00Z'),
    });
  });

  it('passes sanitized metadata and the exact rejection key', async () => {
    const db = fakeDb(async () => storedRow());
    await insertRejection(db, record);
    const [text, values] = (db.query as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      unknown[],
    ];
    expect(text).toContain('ON CONFLICT ("rejectionKey") DO NOTHING');
    expect(values).toHaveLength(11);
    expect(values[0]).toBe('SCHEMA_VIOLATION');
    expect(values[7]).toBe(bodySha256);
    expect(values[8]).toBe(123);
    expect(values[9]).toBe('{"password":"[REDACTED]"}');
    expect(values[10]).toBe(rejectionKey);
  });

  it('stores a hash-only rejection with a null payload', async () => {
    const db = fakeDb(async () => storedRow());
    await insertRejection(db, { ...record, redactedPayload: null });
    const values = (db.query as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as unknown[];
    expect(values[9]).toBeNull();
  });

  it('confirms an existing durable row before returning duplicate', async () => {
    const db = fakeDb(async (text) =>
      text.includes('INSERT INTO ingestion_rejections') ? { rows: [], rowCount: 0 } : storedRow(),
    );
    expect(await insertRejection(db, record)).toEqual({
      class: 'duplicate',
      id: '7',
      receivedAt: new Date('2026-12-07T00:00:00Z'),
    });
  });

  it('fails closed when a conflicting key cannot be confirmed', async () => {
    const db = fakeDb(async () => ({ rows: [], rowCount: 0 }));
    expect(await insertRejection(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: 'rejection row not found after conflict',
    });
  });

  it('confirms on the rejectionKey unique constraint', async () => {
    const db = fakeDb(async (text) => {
      if (text.includes('INSERT INTO ingestion_rejections')) {
        throw { code: '23505', constraint: REJECTION_KEY_CONSTRAINT };
      }
      return storedRow();
    });
    expect(await insertRejection(db, record)).toEqual({
      class: 'duplicate',
      id: '7',
      receivedAt: new Date('2026-12-07T00:00:00Z'),
    });
  });

  it('returns dependency_unavailable when the confirmation query fails', async () => {
    const db = fakeDb(async (text) => {
      if (text.includes('INSERT INTO ingestion_rejections')) {
        throw { code: '23505', constraint: REJECTION_KEY_CONSTRAINT };
      }
      throw { code: '08006' };
    });
    expect(await insertRejection(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: '08006',
    });
  });

  it('returns dependency_unavailable for a generic confirmation failure', async () => {
    const db = fakeDb(async (text) => {
      if (text.includes('INSERT INTO ingestion_rejections')) {
        throw { code: '23505', constraint: REJECTION_KEY_CONSTRAINT };
      }
      throw new Error('socket closed');
    });
    expect(await insertRejection(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: 'unknown database error',
    });
  });

  it.each([
    ['40001', { class: 'transient_failure', cause: '40001' }],
    ['57014', { class: 'transient_failure', cause: '57014' }],
    ['08006', { class: 'dependency_unavailable', cause: '08006' }],
    ['23505', { class: 'dependency_unavailable', cause: '23505' }],
  ])('maps SQLSTATE %s', async (code, expected) => {
    const db = fakeDb(async () => {
      throw { code };
    });
    expect(await insertRejection(db, record)).toEqual(expected);
  });

  it('fails closed for a non-database error', async () => {
    const db = fakeDb(async () => {
      throw new Error('no code');
    });
    expect(await insertRejection(db, record)).toEqual({
      class: 'dependency_unavailable',
      cause: 'unknown database error',
    });
  });
});
