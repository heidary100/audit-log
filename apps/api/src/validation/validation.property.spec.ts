import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createProducerRegistry } from '../ingestion/producer-registry.js';
import { classifyDelivery } from './delivery-classifier.js';
import { loadEventSchema } from './event-schema.js';
import { EventValidationError } from './errors.js';
import { measureJsonDepth } from './limits.js';
import { parseStrictJson } from './strict-json.js';
import { normalizeOccurredAt } from './timestamp.js';

const registry = createProducerRegistry(
  {
    developmentOnly: true,
    producers: [
      {
        brokerUserId: 'audit-producer-dev',
        producerId: 'admin-console-dev',
        allowedSources: [{ product: 'admin-console', environment: 'development' }],
      },
    ],
  },
  'development',
);
const validator = loadEventSchema();
const encoder = new TextEncoder();

function jsonDepth(value: unknown): number {
  if (Array.isArray(value)) {
    return 1 + Math.max(0, ...value.map((item) => jsonDepth(item)));
  }
  if (value !== null && typeof value === 'object') {
    return 1 + Math.max(0, ...Object.values(value).map((item) => jsonDepth(item)));
  }
  return 0;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function offsetTimestamp(epochMilliseconds: number, offsetMinutes: number): string {
  const shifted = new Date(epochMilliseconds + offsetMinutes * 60_000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absolute = Math.abs(offsetMinutes);
  return (
    `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1, 2)}-${pad(shifted.getUTCDate(), 2)}` +
    `T${pad(shifted.getUTCHours(), 2)}:${pad(shifted.getUTCMinutes(), 2)}:${pad(shifted.getUTCSeconds(), 2)}` +
    `.${pad(shifted.getUTCMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(absolute / 60), 2)}:${pad(absolute % 60, 2)}`
  );
}

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    occurredAt: '2026-12-05T09:41:00.000Z',
    source: { product: 'admin-console', environment: 'development' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    actor: { type: 'USER', id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d' },
    entity: { type: 'user', id: 'entity-1' },
    change: { before: {}, after: {} },
    error: null,
    batch: null,
    metadata: {},
    ...overrides,
  };
}

describe('validation properties', () => {
  it('measures exactly the container depth of any generated JSON value', () => {
    fc.assert(
      fc.property(fc.jsonValue({ depthSize: 'small' }), (value) => {
        expect(measureJsonDepth(JSON.stringify(value))).toBe(jsonDepth(value));
      }),
    );
  });

  it('round-trips any generated JSON value through the strict parser', () => {
    fc.assert(
      fc.property(fc.jsonValue({ depthSize: 'small' }), (value) => {
        const serialized = JSON.stringify(value);
        expect(parseStrictJson(serialized)).toEqual(JSON.parse(serialized));
      }),
    );
  });

  it('rejects a duplicate key regardless of the surrounding generated value', () => {
    fc.assert(
      fc.property(fc.jsonValue({ depthSize: 'small' }), (value) => {
        const serialized = JSON.stringify({ value });
        const duplicate = serialized.slice(0, -1) + ',"value":null}';
        expect(() => parseStrictJson(duplicate)).toThrow(EventValidationError);
      }),
    );
  });

  it('rejects any escaped lone surrogate code unit in a value or key', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0xd800, max: 0xdfff }), (codeUnit) => {
        const escape = `\\u${codeUnit.toString(16).padStart(4, '0')}`;
        expect(() => parseStrictJson(`"${escape}"`)).toThrow(EventValidationError);
        expect(() => parseStrictJson(`{"${escape}":1}`)).toThrow(EventValidationError);
      }),
    );
  });

  it('rejects every numeric literal that overflows to infinity', () => {
    fc.assert(
      fc.property(fc.integer({ min: 309, max: 400 }), (exponent) => {
        expect(() => parseStrictJson(`1e${exponent}`)).toThrow(EventValidationError);
      }),
    );
  });

  it('normalizes any UTC instant to exactly six fractional digits', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4_102_444_800_000 }), (epochMilliseconds) => {
        const iso = new Date(epochMilliseconds).toISOString();
        const expected = iso.replace(/\.(\d{3})Z$/, '.$1000Z');
        expect(normalizeOccurredAt(iso)).toBe(expected);
      }),
    );
  });

  it('preserves the instant for any generated offset', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 4_102_444_800_000 }),
        fc.integer({ min: -720, max: 720 }),
        (epochMilliseconds, offsetMinutes) => {
          const expected = new Date(epochMilliseconds).toISOString().replace(/\.(\d{3})Z$/, '.$1000Z');
          expect(normalizeOccurredAt(offsetTimestamp(epochMilliseconds, offsetMinutes))).toBe(
            expected,
          );
        },
      ),
    );
  });

  it('classifies any unsupported version before schema validation', () => {
    fc.assert(
      fc.property(
        fc.string().filter((version) => version !== '1.0'),
        (version) => {
          const outcome = classifyDelivery(
            { brokerUserId: 'audit-producer-dev', body: encoder.encode(JSON.stringify(event({ schemaVersion: version }))) },
            { registry, validator, maxPayloadBytes: 65536, maxJsonDepth: 32 },
          );
          expect(outcome.class).toBe('rejected');
          if (outcome.class === 'rejected') {
            expect(outcome.reason).toBe('UNSUPPORTED_SCHEMA_VERSION');
          }
        },
      ),
    );
  });

  it('accepts every schema-valid event regardless of key order', () => {
    fc.assert(
      fc.property(
        fc.dictionary(fc.string({ minLength: 1 }), fc.jsonValue({ depthSize: 'small' }), {
          maxKeys: 5,
        }),
        (metadata) => {
          const reversed = Object.fromEntries(Object.entries(event({ metadata })).reverse());
          const outcome = classifyDelivery(
            { brokerUserId: 'audit-producer-dev', body: encoder.encode(JSON.stringify(reversed)) },
            { registry, validator, maxPayloadBytes: 65536, maxJsonDepth: 32 },
          );
          expect(outcome.class).toBe('accepted');
        },
      ),
    );
  });
});
