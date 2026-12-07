import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  QUERY_ACTIONS,
  QUERY_ACTOR_TYPES,
  QUERY_CATEGORIES,
  QUERY_CURSOR_MAX_LENGTH,
  QUERY_ENVIRONMENTS,
  QUERY_LIMIT_DEFAULT,
  QUERY_LIMIT_MAX,
  QUERY_ORDERS,
  QUERY_OUTCOMES,
  parseBatchPath,
  parseEventIdPath,
  parseListEventsQuery,
} from './query-params.js';

const eventSchema = JSON.parse(
  readFileSync(resolve(process.cwd(), '../../docs/schemas/event.v1.schema.json'), 'utf8'),
) as { $defs: Record<string, { enum?: string[]; pattern?: string; maxLength?: number }> };
const openapiSource = readFileSync(
  resolve(process.cwd(), '../../docs/schemas/openapi.v1.yaml'),
  'utf8',
);

const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';

function fullQuery(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    order: 'receivedAt.asc',
    from: '2026-12-05T09:41:00Z',
    to: '2026-12-05T10:41:00+01:00',
    receivedFrom: '2026-12-05T09:41:00.123456789Z',
    receivedTo: '2026-12-05T09:41:01Z',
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
    limit: '200',
    cursor: 'cursor-value',
    ...overrides,
  };
}

describe('canonical parser constants', () => {
  it('matches the canonical event schema enums and patterns', () => {
    expect([...QUERY_CATEGORIES]).toEqual(eventSchema.$defs['category']?.enum);
    expect([...QUERY_ACTIONS]).toEqual(eventSchema.$defs['action']?.enum);
    expect([...QUERY_OUTCOMES]).toEqual(eventSchema.$defs['outcome']?.enum);
    expect([...QUERY_ACTOR_TYPES]).toEqual(eventSchema.$defs['actorType']?.enum);
    expect([...QUERY_ENVIRONMENTS]).toEqual(eventSchema.$defs['environment']?.enum);
    expect(eventSchema.$defs['uuid']?.pattern).toBe(
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    );
    expect(eventSchema.$defs['product']?.pattern).toBe('^[a-z0-9][a-z0-9-]{0,63}$');
    expect(eventSchema.$defs['actorId']?.maxLength).toBe(255);
    expect(eventSchema.$defs['entityId']?.maxLength).toBe(255);
    expect(eventSchema.$defs['traceRef']?.maxLength).toBe(128);
  });

  it('matches the canonical OpenAPI order, limit, cursor and producer rules', () => {
    expect([...QUERY_ORDERS]).toEqual(['occurredAt.desc', 'receivedAt.asc']);
    expect(openapiSource).toMatch(/enum: \[occurredAt\.desc, receivedAt\.asc\]/);
    expect(openapiSource).toMatch(/minimum: 1, maximum: 200, default: 50/);
    expect(openapiSource).toMatch(/type: string, minLength: 1, maxLength: 512/);
    expect(openapiSource).toMatch(/pattern: "\^\[a-z0-9\]\[a-z0-9-\]\{0,63\}\$"/);
  });

  it('does not expose the deferred actorIdentifier parameter', () => {
    expect(openapiSource).not.toMatch(/name: actorIdentifier/);
    expect(Object.keys(fullQuery())).not.toContain('actorIdentifier');
  });
});

describe('parseListEventsQuery', () => {
  it('applies the documented defaults', () => {
    expect(parseListEventsQuery({})).toMatchObject({
      order: 'occurredAt.desc',
      limit: QUERY_LIMIT_DEFAULT,
      cursor: undefined,
      from: undefined,
    });
  });

  it('parses every approved filter and normalizes timestamps to UTC microseconds', () => {
    const parsed = parseListEventsQuery(fullQuery());
    expect(parsed).toMatchObject({
      order: 'receivedAt.asc',
      limit: 200,
      cursor: 'cursor-value',
      from: '2026-12-05T09:41:00.000000Z',
      to: '2026-12-05T09:41:00.000000Z',
      receivedFrom: '2026-12-05T09:41:00.123456Z',
      receivedTo: '2026-12-05T09:41:01.000000Z',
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
    });
  });

  it('accepts both orderings and the limit boundaries', () => {
    expect(parseListEventsQuery({ order: 'occurredAt.desc' }).order).toBe('occurredAt.desc');
    expect(parseListEventsQuery({ order: 'receivedAt.asc' }).order).toBe('receivedAt.asc');
    expect(parseListEventsQuery({ limit: '1' }).limit).toBe(1);
    expect(parseListEventsQuery({ limit: String(QUERY_LIMIT_MAX) }).limit).toBe(QUERY_LIMIT_MAX);
  });

  it.each(['createdAt.desc', 'occurredAt.asc', '', 'OCCURREDAT.DESC'])(
    'rejects the order %s',
    (order) => {
      expect(() => parseListEventsQuery({ order })).toThrow(/order/);
    },
  );

  it.each(['0', '201', '01', '1.5', '-1', 'abc', ' 1'])('rejects limit %s', (limit) => {
    expect(() => parseListEventsQuery({ limit })).toThrow(/limit must be an integer/);
  });

  it.each(['category', 'action', 'outcome', 'actorType', 'sourceEnvironment'])(
    'rejects unsupported %s enum values',
    (key) => {
      expect(() => parseListEventsQuery({ [key]: 'NOT_A_VALUE' })).toThrow(
        new RegExp(key),
      );
    },
  );

  it.each(['from', 'to', 'receivedFrom', 'receivedTo'])(
    'rejects invalid %s timestamps',
    (key) => {
      expect(() => parseListEventsQuery({ [key]: 'not-a-timestamp' })).toThrow(
        new RegExp(key),
      );
    },
  );

  it.each(['2026-02-29T00:00:00Z', '2026-04-31T00:00:00Z', '2026-01-01T00:00:00'])(
    'rejects the invalid calendar timestamp %s',
    (value) => {
      expect(() => parseListEventsQuery({ from: value })).toThrow(/from/);
    },
  );

  it.each([
    ['batchId', UUID.toUpperCase()],
    ['batchId', `urn:uuid:${UUID}`],
    ['batchId', 'not-a-uuid'],
  ])('rejects the non-canonical UUID %s=%s', (key, value) => {
    expect(() => parseListEventsQuery({ [key]: value })).toThrow(/canonical lowercase UUID/);
  });

  it.each([
    ['producerId', 'Admin Console'],
    ['producerId', 'admin_console'],
    ['producerId', `${'a'.repeat(65)}`],
    ['sourceProduct', 'Admin'],
    ['entityType', 'Entity Type'],
  ])('rejects the non-canonical text %s=%s', (key, value) => {
    expect(() => parseListEventsQuery({ [key]: value })).toThrow(new RegExp(key));
  });

  it.each([
    ['actorId', 255],
    ['entityId', 255],
    ['requestId', 128],
    ['correlationId', 128],
  ])('accepts %s at its maximum length and rejects one longer', (key, max) => {
    expect(parseListEventsQuery({ [key]: 'a'.repeat(max) })[key as 'actorId']).toHaveLength(max);
    expect(() => parseListEventsQuery({ [key]: 'a'.repeat(max + 1) })).toThrow(
      /exceeds its maximum length/,
    );
  });

  it('rejects unknown parameters including actorIdentifier', () => {
    expect(() => parseListEventsQuery({ actorIdentifier: 'x' })).toThrow(
      /Unknown query parameter: actorIdentifier/,
    );
    expect(() => parseListEventsQuery({ unknown: 'x' })).toThrow(/Unknown query parameter/);
  });

  it.each([
    ['limit', ['1', '2']],
    ['from', ['2026-12-05T09:41:00Z', '2026-12-05T09:41:01Z']],
    ['cursor', ['a', 'b']],
  ])('rejects a repeated %s parameter', (key, value) => {
    expect(() => parseListEventsQuery({ [key]: value })).toThrow(/must not be repeated/);
  });

  it.each([
    ['order', ''],
    ['from', ''],
    ['producerId', ''],
    ['cursor', ''],
  ])('rejects an empty %s value', (key) => {
    expect(() => parseListEventsQuery({ [key]: '' })).toThrow(/must not be empty/);
  });

  it('rejects non-string/object parameter values', () => {
    expect(() => parseListEventsQuery({ order: { nested: true } })).toThrow(/malformed/);
    expect(() => parseListEventsQuery({ limit: 42 })).toThrow(/malformed/);
  });

  it('bounds the cursor at 512 characters', () => {
    expect(
      parseListEventsQuery({ cursor: 'a'.repeat(QUERY_CURSOR_MAX_LENGTH) }).cursor,
    ).toHaveLength(512);
    expect(() =>
      parseListEventsQuery({ cursor: 'a'.repeat(QUERY_CURSOR_MAX_LENGTH + 1) }),
    ).toThrow(/cursor exceeds its maximum length/);
  });
});

describe('parseEventIdPath', () => {
  it('accepts only the canonical lowercase UUID', () => {
    expect(parseEventIdPath(UUID)).toBe(UUID);
  });

  it.each(['', UUID.toUpperCase(), `urn:uuid:${UUID}`, 'not-a-uuid'])(
    'rejects %s',
    (value) => {
      expect(() => parseEventIdPath(value)).toThrow(/canonical lowercase UUID/);
    },
  );
});

describe('parseBatchPath', () => {
  it('accepts a canonical producerId and lowercase UUID', () => {
    expect(parseBatchPath('admin-console', UUID)).toEqual({
      producerId: 'admin-console',
      batchId: UUID,
    });
  });

  it.each([
    ['uppercase UUID', 'admin-console', UUID.toUpperCase()],
    ['urn UUID', 'admin-console', `urn:uuid:${UUID}`],
    ['empty batch', 'admin-console', ''],
    ['overlong producer', `${'a'.repeat(65)}`, UUID],
    ['uppercase producer', 'Admin-Console', UUID],
    ['empty producer', '', UUID],
  ])('rejects %s', (_label, producerId, batchId) => {
    expect(() => parseBatchPath(producerId, batchId)).toThrow();
  });
});
