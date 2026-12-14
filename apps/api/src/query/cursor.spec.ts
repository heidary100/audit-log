import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { validateCursorKeyConfig } from '../config/cursor-key.js';
import { CursorCodec } from './cursor.js';
import type { ListEventsQuery } from './query-params.js';

const KEY_A = Buffer.alloc(32, 1).toString('base64');
const KEY_B = Buffer.alloc(32, 2).toString('base64');
const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';
const TS = '2026-12-05T09:41:00.123456Z';

class FakeClock {
  value = 0;

  now(): number {
    return this.value;
  }
}

function keys(active = 'active-1', previous?: 'previous-1') {
  return validateCursorKeyConfig({
    activeKey: KEY_A,
    activeKeyId: active,
    ...(previous === undefined ? {} : { previousKey: KEY_B, previousKeyId: previous }),
  });
}

export function query(overrides: Partial<ListEventsQuery> = {}): ListEventsQuery {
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

function codec(
  clock: FakeClock,
  workKeys = keys(),
  ttlSeconds = 900,
): CursorCodec {
  return new CursorCodec({ keys: workKeys, ttlSeconds, clock });
}

function encodeBody(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function invalidCursorPayload(payload: Record<string, unknown>): string {
  return `${encodeBody(payload)}.AA`;
}

describe('CursorCodec round-trip', () => {
  it.each(['occurredAt.desc', 'receivedAt.asc'] as const)(
    'round-trips both orderings (%s) and binds the query',
    (order) => {
      const clock = new FakeClock();
      const cursor = codec(clock);
      const value = query({ order, producerId: 'admin-console' });
      const encoded = cursor.issue(value, TS, UUID);
      expect(cursor.verify(encoded, value)).toEqual({ eventId: UUID, sortTimestamp: TS });
    },
  );

  it('does not contain an internal row id and uses only documented fields', () => {
    const encoded = codec(new FakeClock()).issue(query(), TS, UUID);
    const body = encoded.split('.')[0] as string;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    expect(Object.keys(payload).sort()).toEqual(['e', 'f', 'i', 'k', 'o', 't', 'v', 'x']);
    expect(payload).not.toHaveProperty('id');
    expect(payload['e']).toBe(UUID);
  });

  it('stays within 512 characters with the largest key id and maximal filters', () => {
    const maxKeyId = 'A'.repeat(64);
    const workKeys = validateCursorKeyConfig({
      activeKey: KEY_A,
      activeKeyId: maxKeyId,
    });
    const maximal = query({
      order: 'receivedAt.asc',
      from: '2026-12-05T09:41:00.123456Z',
      to: '2026-12-05T09:41:00.123456Z',
      receivedFrom: '2026-12-05T09:41:00.123456Z',
      receivedTo: '2026-12-05T09:41:00.123456Z',
      category: 'AUTHENTICATION',
      action: 'LOGOUT',
      outcome: 'FAILURE',
      producerId: 'a'.repeat(64),
      sourceProduct: 'a'.repeat(64),
      sourceEnvironment: 'production',
      actorType: 'UNRESOLVED',
      actorId: 'a'.repeat(255),
      entityType: 'a'.repeat(64),
      entityId: 'a'.repeat(255),
      batchId: UUID,
      requestId: 'a'.repeat(128),
      correlationId: 'a'.repeat(128),
    });
    const encoded = codec(new FakeClock(), workKeys).issue(maximal, TS, UUID);
    expect(encoded.length).toBeLessThanOrEqual(512);
  });

  it('rejects a constructed cursor that would exceed the 512-character contract limit', () => {
    expect(() =>
      codec(new FakeClock()).issue(query(), TS, 'a'.repeat(600)),
    ).toThrow(/contract limit/);
  });
});

describe('CursorCodec rejection', () => {
  it('rejects a tampered payload and a tampered signature', () => {
    const clock = new FakeClock();
    const cursor = codec(clock);
    const value = query();
    const encoded = cursor.issue(value, TS, UUID);
    const [body, signature] = encoded.split('.') as [string, string];

    expect(() => cursor.verify(`${body.slice(0, -1)}A.${signature}`, value)).toThrow(/cursor/);
    expect(() => cursor.verify(`${body}.${signature.slice(0, -1)}A`, value)).toThrow(/cursor/);
  });

  it('rejects truncated and malformed cursor encodings', () => {
    const cursor = codec(new FakeClock());
    const value = query();
    for (const encoded of ['', 'abc', 'a.b.c', '!.AA', 'abc.', '.abc', 'A.A', 'a'.repeat(513)]) {
      expect(() => cursor.verify(encoded, value)).toThrow(/cursor/);
    }
  });

  it('rejects a wrong signing key even with the same key id', () => {
    const clock = new FakeClock();
    const issued = codec(clock).issue(query(), TS, UUID);
    const otherKey = validateCursorKeyConfig({
      activeKey: Buffer.alloc(32, 9).toString('base64'),
      activeKeyId: 'active-1',
    });
    expect(() => codec(clock, otherKey).verify(issued, query())).toThrow(/cursor/);
  });

  it('rejects an unknown key id and selects the previous key when configured', () => {
    const clock = new FakeClock();
    const old = codec(clock); // active-1 with KEY_A
    const issued = old.issue(query(), TS, UUID);

    const rotated = codec(
      clock,
      validateCursorKeyConfig({
        activeKey: KEY_B,
        activeKeyId: 'active-2',
        previousKey: KEY_A,
        previousKeyId: 'active-1',
      }),
    );
    expect(rotated.verify(issued, query())).toEqual({ eventId: UUID, sortTimestamp: TS });

    const withoutPrevious = codec(
      clock,
      validateCursorKeyConfig({ activeKey: KEY_B, activeKeyId: 'active-2' }),
    );
    expect(() => withoutPrevious.verify(issued, query())).toThrow(/cursor/);
  });

  it('rejects an order or filter mismatch', () => {
    const clock = new FakeClock();
    const cursor = codec(clock);
    const issued = cursor.issue(query({ producerId: 'admin-console' }), TS, UUID);
    expect(() => cursor.verify(issued, query({ producerId: 'other' }))).toThrow(/cursor/);
    expect(() => cursor.verify(issued, query({ order: 'receivedAt.asc', producerId: 'admin-console' }))).toThrow(
      /cursor/,
    );
  });

  it('accepts until the expiry boundary and rejects at expiry', () => {
    const clock = new FakeClock();
    const cursor = codec(clock, keys(), 10);
    const issued = cursor.issue(query(), TS, UUID);
    clock.value = 9_000;
    expect(cursor.verify(issued, query())).toBeDefined();
    clock.value = 10_000;
    expect(() => cursor.verify(issued, query())).toThrow(/expired/);
  });

  it.each([
    ['unsupported version', { v: 2, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: TS, e: UUID, i: 0, x: 10 }],
    ['unknown key id', { v: 1, k: 'unknown', o: 'occurredAt.desc', f: 'x', t: TS, e: UUID, i: 0, x: 10 }],
    ['unknown ordering', { v: 1, k: 'active-1', o: 'other', f: 'x', t: TS, e: UUID, i: 0, x: 10 }],
    ['empty fingerprint', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: '', t: TS, e: UUID, i: 0, x: 10 }],
    ['non-canonical timestamp', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: '2026-12-05T09:41:00Z', e: UUID, i: 0, x: 10 }],
    ['invalid timestamp', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: 'bad', e: UUID, i: 0, x: 10 }],
    ['non-uuid anchor', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: TS, e: 'x', i: 0, x: 10 }],
    ['non-integer times', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: TS, e: UUID, i: 0.5, x: 10 }],
    ['expiry before issue', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: TS, e: UUID, i: 10, x: 10 }],
    ['extra fields', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: TS, e: UUID, i: 0, x: 10, id: '1' }],
    ['non-object payload', []],
    ['empty key id', { v: 1, k: '', o: 'occurredAt.desc', f: 'x', t: TS, e: UUID, i: 0, x: 10 }],
    ['overlong key id', { v: 1, k: 'A'.repeat(65), o: 'occurredAt.desc', f: 'x', t: TS, e: UUID, i: 0, x: 10 }],
    ['non-string timestamp', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: 1, e: UUID, i: 0, x: 10 }],
    ['non-string anchor', { v: 1, k: 'active-1', o: 'occurredAt.desc', f: 'x', t: TS, e: 1, i: 0, x: 10 }],
  ])('rejects a malformed payload: %s', (_label, payload) => {
    expect(() =>
      codec(new FakeClock()).verify(invalidCursorPayload(payload as Record<string, unknown>), query()),
    ).toThrow(/cursor/);
  });

  it('rejects a body that is not valid JSON/object', () => {
    const cursor = codec(new FakeClock());
    const notJson = `${Buffer.from('{', 'utf8').toString('base64url')}.AA`;
    expect(() => cursor.verify(notJson, query())).toThrow(/cursor/);
  });

  it('rejects a non-canonical base64url body', () => {
    expect(() => codec(new FakeClock()).verify('abc$%2e.def', query())).toThrow(/cursor/);
  });

  it('rejects a cursor issued under a different allowedProducerIds scope', () => {
    const clock = new FakeClock();
    const cursor = codec(clock);
    const issued = cursor.issue(query(), TS, UUID, ['pilot-a']);
    expect(cursor.verify(issued, query(), ['pilot-a'])).toEqual({
      eventId: UUID,
      sortTimestamp: TS,
    });
    expect(() => cursor.verify(issued, query(), ['pilot-b'])).toThrow(/cursor/);
    expect(() => cursor.verify(issued, query())).toThrow(/cursor/);
  });
});
