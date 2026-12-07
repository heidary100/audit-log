import { describe, expect, it } from 'vitest';
import { createProducerRegistry } from '../ingestion/producer-registry.js';
import { assertSourceAuthorized, classifyDelivery } from './delivery-classifier.js';
import type { EventSchemaValidator } from './event-schema.js';
import { loadEventSchema } from './event-schema.js';
import { EventValidationError, type RejectionReason } from './errors.js';

const EVENT_ID = '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10';
const BATCH_ID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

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

function eventWith(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    eventId: EVENT_ID,
    occurredAt: '2026-12-05T17:30:00+03:30',
    source: { product: 'admin-console', environment: 'development' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    actor: {
      type: 'USER',
      id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      identifier: 'j.doe',
    },
    entity: { type: 'user', id: 'entity-1' },
    change: { before: {}, after: {} },
    error: null,
    batch: null,
    metadata: {},
    ...overrides,
  };
}

function bodyOf(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

function classify(
  body: Uint8Array,
  brokerUserId: string | null | undefined = 'audit-producer-dev',
  dependencies: Partial<Parameters<typeof classifyDelivery>[1]> = {},
) {
  return classifyDelivery(
    { brokerUserId, body },
    {
      registry,
      validator,
      maxPayloadBytes: 65536,
      maxJsonDepth: 32,
      ...dependencies,
    },
  );
}

function expectRejection(outcome: ReturnType<typeof classifyDelivery>, reason: RejectionReason): void {
  expect(outcome.class).toBe('rejected');
  if (outcome.class !== 'rejected') {
    expect.unreachable('expected rejection');
  }
  expect(outcome.reason).toBe(reason);
}

describe('classifyDelivery', () => {
  it('accepts a schema-valid, authorized event and normalizes occurredAt', () => {
    const outcome = classify(bodyOf(eventWith()));

    expect(outcome.class).toBe('accepted');
    if (outcome.class !== 'accepted') {
      expect.unreachable('expected acceptance');
    }
    expect(outcome.producerId).toBe('admin-console-dev');
    expect((outcome.event as Record<string, unknown>)['occurredAt']).toBe(
      '2026-12-05T14:00:00.000000Z',
    );
  });

  it('rejects an undefined identity before parsing', () => {
    expectRejection(
      classifyDelivery(
        { brokerUserId: undefined, body: encoder.encode('{') },
        { registry, validator, maxPayloadBytes: 65536, maxJsonDepth: 32 },
      ),
      'MISSING_PRODUCER_IDENTITY',
    );
  });

  it.each([null, ''])('rejects an empty identity (%s) before parsing', (brokerUserId) => {
    expectRejection(classify(encoder.encode('{'), brokerUserId), 'MISSING_PRODUCER_IDENTITY');
  });

  it('rejects an unknown identity before parsing', () => {
    expectRejection(classify(encoder.encode('{'), 'unknown-producer'), 'UNKNOWN_PRODUCER');
  });

  it('treats a whitespace identity as present but unknown', () => {
    expectRejection(classify(encoder.encode('{'), '  '), 'UNKNOWN_PRODUCER');
  });

  it('checks size before UTF-8 and parsing', () => {
    expectRejection(
      classify(new Uint8Array([0xff, 0xff]), 'audit-producer-dev', { maxPayloadBytes: 1 }),
      'PAYLOAD_TOO_LARGE',
    );
  });

  it('checks strict UTF-8 before version parsing', () => {
    const body = encoder.encode('{"schemaVersion":"2.0",');
    const invalid = new Uint8Array([...body, 0xff]);
    expectRejection(classify(invalid), 'MALFORMED_JSON');
  });

  it('checks depth before parsing', () => {
    expectRejection(
      classify(encoder.encode('[[[]]]'), 'audit-producer-dev', { maxJsonDepth: 2 }),
      'NESTING_TOO_DEEP',
    );
  });

  it('checks strict parsing before the supported version', () => {
    expectRejection(classify(encoder.encode('{"schemaVersion":"2.0",}')), 'MALFORMED_JSON');
    expectRejection(
      classify(encoder.encode('{"schemaVersion":"2.0","a":1,"a":2}')),
      'MALFORMED_JSON',
    );
  });

  it('checks the supported version before schema validation', () => {
    const outcome = classify(bodyOf(eventWith({ schemaVersion: '2.0', action: 'LOGIN' })));
    expectRejection(outcome, 'UNSUPPORTED_SCHEMA_VERSION');
    expect(outcome.class === 'rejected' ? outcome.parsed : undefined).toMatchObject({
      schemaVersion: '2.0',
    });
  });

  it('does not attach parsed data to a pre-parse rejection', () => {
    const outcome = classify(encoder.encode('{'));
    expectRejection(outcome, 'MALFORMED_JSON');
    expect(outcome).not.toHaveProperty('parsed');
  });

  it('rejects a missing schemaVersion as a schema violation', () => {
    const event = eventWith();
    delete event['schemaVersion'];
    expectRejection(classify(bodyOf(event)), 'SCHEMA_VIOLATION');
  });

  it('checks schema validation before semantic batch rules', () => {
    expectRejection(
      classify(
        bodyOf(
          eventWith({
            category: 'ENTITY',
            action: 'LOGIN',
            batch: { batchId: BATCH_ID, sequence: 2, total: 1 },
          }),
        ),
      ),
      'SCHEMA_VIOLATION',
    );
  });

  it('rejects a schema-valid batch whose sequence is not below the total', () => {
    expectRejection(
      classify(bodyOf(eventWith({ batch: { batchId: BATCH_ID, sequence: 1, total: 1 } }))),
      'BATCH_SEQUENCE_OUT_OF_RANGE',
    );
  });

  it('rejects an unauthorized product after schema and semantics', () => {
    expectRejection(
      classify(
        bodyOf(eventWith({ source: { product: 'billing-admin', environment: 'development' } })),
      ),
      'PRODUCT_NOT_AUTHORIZED',
    );
  });

  it('rejects an unauthorized environment', () => {
    expectRejection(
      classify(
        bodyOf(eventWith({ source: { product: 'admin-console', environment: 'production' } })),
      ),
      'PRODUCT_NOT_AUTHORIZED',
    );
  });

  it('preserves bounded validator detail in the rejection', () => {
    const rejectingValidator: EventSchemaValidator = {
      supportedVersions: ['1.0'],
      validate: () => ({ valid: false, detail: [{ path: '/change/after/password', keyword: 'type' }] }),
    };
    const outcome = classify(bodyOf(eventWith()), 'audit-producer-dev', {
      validator: rejectingValidator,
    });
    expectRejection(outcome, 'SCHEMA_VIOLATION');
    expect(outcome.class === 'rejected' ? outcome.detail : []).toEqual([
      { path: '/change/after/password', keyword: 'type' },
    ]);
  });

  it('rethrows unexpected errors instead of misclassifying them', () => {
    const explodingValidator: EventSchemaValidator = {
      supportedVersions: ['1.0'],
      validate: () => {
        throw new Error('programming fault');
      },
    };
    expect(() =>
      classify(bodyOf(eventWith()), 'audit-producer-dev', { validator: explodingValidator }),
    ).toThrow('programming fault');
  });
});

describe('assertSourceAuthorized', () => {
  const entry = registry.entries[0]!;

  it('rejects an event without a readable source claim', () => {
    expect(() => assertSourceAuthorized(entry, {}, registry)).toThrow(EventValidationError);
  });

  it('accepts the authorized pair and rejects a different product', () => {
    expect(() =>
      assertSourceAuthorized(
        entry,
        { source: { product: 'admin-console', environment: 'development' } },
        registry,
      ),
    ).not.toThrow();
    expect(() =>
      assertSourceAuthorized(
        entry,
        { source: { product: 'billing-admin', environment: 'development' } },
        registry,
      ),
    ).toThrow(EventValidationError);
  });
});
