import { describe, expect, it } from 'vitest';
import { EventValidationError, type RejectionReason } from './errors.js';
import type { JsonValue } from './json.js';
import {
  checkEventSemantics,
  checkSchemaVersion,
  readSourceClaim,
} from './semantics.js';

const EVENT_ID = '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10';
const BATCH_ID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

function expectReason(action: () => unknown, reason: RejectionReason): void {
  try {
    action();
    expect.unreachable('expected a validation error');
  } catch (error) {
    expect(error).toBeInstanceOf(EventValidationError);
    expect((error as EventValidationError).reason).toBe(reason);
  }
}

function eventWith(overrides: Record<string, JsonValue> = {}): JsonValue {
  return { eventId: EVENT_ID, ...overrides };
}

describe('checkSchemaVersion', () => {
  it('returns a supported version', () => {
    expect(checkSchemaVersion({ schemaVersion: '1.0' })).toBe('1.0');
  });

  it.each([
    ['a scalar', 42],
    ['null', null],
    ['an array', []],
  ])('rejects %s as a schema violation', (_label, value) => {
    expectReason(() => checkSchemaVersion(value as JsonValue), 'SCHEMA_VIOLATION');
  });

  it.each([
    ['missing', undefined],
    ['non-string', 1],
    ['null', null],
  ])('rejects a %s schemaVersion as a schema violation', (_label, version) => {
    const value: Record<string, JsonValue> = {};
    if (version !== undefined) {
      value['schemaVersion'] = version as JsonValue;
    }
    expectReason(() => checkSchemaVersion(value), 'SCHEMA_VIOLATION');
  });

  it('rejects an unsupported version', () => {
    expectReason(() => checkSchemaVersion({ schemaVersion: '2.0' }), 'UNSUPPORTED_SCHEMA_VERSION');
  });
});

describe('checkEventSemantics', () => {
  it('accepts a canonical event without a batch', () => {
    expect(() => checkEventSemantics(eventWith())).not.toThrow();
  });

  it('accepts a null batch', () => {
    expect(() => checkEventSemantics(eventWith({ batch: null }))).not.toThrow();
  });

  it('accepts a batch with sequence below total', () => {
    expect(() =>
      checkEventSemantics(
        eventWith({ batch: { batchId: BATCH_ID, sequence: 0, total: 1 } }),
      ),
    ).not.toThrow();
  });

  it.each([
    ['a scalar', 42],
    ['an array', []],
  ])('rejects %s event body', (_label, value) => {
    expectReason(() => checkEventSemantics(value as JsonValue), 'SCHEMA_VIOLATION');
  });

  it.each([
    ['missing', undefined],
    ['non-string', 1],
    ['uppercase', '3F6E1C2A-9B2E-4A5C-8D1F-0E2A4B6C8D10'],
    ['urn-prefixed', `urn:uuid:${EVENT_ID}`],
    ['malformed', 'not-a-uuid'],
  ])('rejects a %s eventId', (_label, eventId) => {
    const value: Record<string, JsonValue> = {};
    if (eventId !== undefined) {
      value['eventId'] = eventId as JsonValue;
    }
    expectReason(() => checkEventSemantics(value), 'SCHEMA_VIOLATION');
  });

  it('rejects a non-object batch', () => {
    expectReason(() => checkEventSemantics(eventWith({ batch: 1 })), 'SCHEMA_VIOLATION');
  });

  it.each(['batchId', 'sequence', 'total'])('rejects a batch missing %s', (field) => {
    const batch: Record<string, JsonValue> = { batchId: BATCH_ID, sequence: 0, total: 1 };
    delete batch[field];
    expectReason(
      () => checkEventSemantics(eventWith({ batch })),
      'SCHEMA_VIOLATION',
    );
  });

  it.each([
    ['uppercase', '0F8E7D6C-5B4A-4392-8170-6F5E4D3C2B1A'],
    ['urn-prefixed', `urn:uuid:${BATCH_ID}`],
    ['non-string', 42],
  ])('rejects a %s batchId', (_label, batchId) => {
    expectReason(
      () =>
        checkEventSemantics(
          eventWith({ batch: { batchId: batchId as JsonValue, sequence: 0, total: 1 } }),
        ),
      'SCHEMA_VIOLATION',
    );
  });

  it.each([
    ['a string', '0'],
    ['a fraction', 0.5],
    ['negative', -1],
  ])('rejects a %s batch sequence', (_label, sequence) => {
    expectReason(
      () =>
        checkEventSemantics(
          eventWith({ batch: { batchId: BATCH_ID, sequence: sequence as JsonValue, total: 1 } }),
        ),
      'SCHEMA_VIOLATION',
    );
  });

  it.each([
    ['a string', '1'],
    ['a fraction', 1.5],
    ['zero', 0],
  ])('rejects a %s batch total', (_label, total) => {
    expectReason(
      () =>
        checkEventSemantics(
          eventWith({ batch: { batchId: BATCH_ID, sequence: 0, total: total as JsonValue } }),
        ),
      'SCHEMA_VIOLATION',
    );
  });

  it.each([
    ['equal', 1, 1],
    ['greater', 2, 1],
  ])('rejects a sequence %s to the total', (_label, sequence, total) => {
    expectReason(
      () =>
        checkEventSemantics(
          eventWith({ batch: { batchId: BATCH_ID, sequence, total } }),
        ),
      'BATCH_SEQUENCE_OUT_OF_RANGE',
    );
  });
});

describe('readSourceClaim', () => {
  it('reads a valid source claim', () => {
    expect(readSourceClaim({ source: { product: 'admin-console', environment: 'development' } })).toEqual({
      product: 'admin-console',
      environment: 'development',
    });
  });

  it.each([
    ['a non-object value', 42],
    ['a missing source', {}],
    ['a non-object source', { source: 1 }],
    ['a non-string product', { source: { product: 1, environment: 'development' } }],
    ['a missing environment', { source: { product: 'admin-console' } }],
    ['an unsupported environment', { source: { product: 'admin-console', environment: 'qa' } }],
  ])('returns undefined for %s', (_label, value) => {
    expect(readSourceClaim(value as JsonValue)).toBeUndefined();
  });
});
