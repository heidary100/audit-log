import { describe, expect, it } from 'vitest';
import { sha256Digest } from '../canonicalization/canonicalize.js';
import { REJECTION_REASONS } from '../validation/errors.js';
import type { JsonValue } from '../validation/json.js';
import { computeRejectionKey } from '../persistence/rejection-repository.js';
import { buildRejectionDraft, formatValidationDetail } from './rejection-builder.js';

const EVENT_ID = '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10';
const BATCH_ID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';
const rawBody = new TextEncoder().encode('{"eventId":"x"}');

function parsed(overrides: Record<string, unknown> = {}): JsonValue {
  return {
    eventId: EVENT_ID,
    batch: { batchId: BATCH_ID, sequence: 0, total: 1 },
    password: 'secret',
    actor: { type: 'UNRESOLVED', identifier: 'typed-password' },
    ...overrides,
  } as JsonValue;
}

describe('buildRejectionDraft', () => {
  it.each([...REJECTION_REASONS])('represents the reason %s', (reason) => {
    const draft = buildRejectionDraft({ reason, rawBody });
    expect(draft.reason).toBe(reason);
    expect(draft.bodySha256).toEqual(sha256Digest(rawBody));
    expect(draft.bodySize).toBe(rawBody.byteLength);
    expect(draft.eventId).toBeNull();
    expect(draft.batchId).toBeNull();
    expect(draft.redactedPayload).toBeNull();
  });

  it('stores canonical event/batch IDs and masked metadata', () => {
    const draft = buildRejectionDraft({
      reason: 'SCHEMA_VIOLATION',
      rawBody,
      parsed: parsed(),
      producerId: 'admin-console-dev',
      brokerUserId: 'audit-producer-dev',
      amqpMessageId: 'm-1',
    });

    expect(draft.eventId).toBe(EVENT_ID);
    expect(draft.batchId).toBe(BATCH_ID);
    expect(draft.producerId).toBe('admin-console-dev');
    expect(draft.brokerUserId).toBe('audit-producer-dev');
    expect(draft.amqpMessageId).toBe('m-1');
    expect(draft.redactedPayload).toEqual({
      eventId: EVENT_ID,
      batch: { batchId: BATCH_ID, sequence: 0, total: 1 },
      password: '[REDACTED]',
      actor: { type: 'UNRESOLVED', identifier: '[REDACTED]' },
    });
    expect(draft.rejectionKey).toEqual(
      computeRejectionKey({
        principal: 'audit-producer-dev',
        messageId: 'm-1',
        rawBodySha256: sha256Digest(rawBody),
      }),
    );
  });

  it.each([
    ['uppercase', { eventId: '3F6E1C2A-9B2E-4A5C-8D1F-0E2A4B6C8D10' }],
    ['urn-prefixed', { eventId: `urn:uuid:${EVENT_ID}` }],
    ['non-string', { eventId: 42 }],
    ['missing', { eventId: undefined }],
  ])('stores no eventId for a %s value', (_label, overrides) => {
    expect(buildRejectionDraft({ reason: 'SCHEMA_VIOLATION', rawBody, parsed: parsed(overrides) }).eventId).toBeNull();
  });

  it.each([
    ['a missing batch', { batch: undefined }],
    ['a null batch', { batch: null }],
    ['a non-object batch', { batch: 'x' }],
    ['an invalid batchId', { batch: { batchId: `urn:uuid:${BATCH_ID}` } }],
  ])('stores no batchId for %s', (_label, overrides) => {
    expect(buildRejectionDraft({ reason: 'SCHEMA_VIOLATION', rawBody, parsed: parsed(overrides) }).batchId).toBeNull();
  });

  it.each([
    ['a scalar', 'scalar'],
    ['null', null],
  ])('is hash-only for %s parsed payload', (_label, value) => {
    const draft = buildRejectionDraft({
      reason: 'MALFORMED_JSON',
      rawBody,
      parsed: value as JsonValue,
    });
    expect(draft.redactedPayload).toBeNull();
    expect(draft.eventId).toBeNull();
    expect(draft.batchId).toBeNull();
  });

  it('forces hash-only for reasons that occur before parsing', () => {
    for (const reason of [
      'PAYLOAD_TOO_LARGE',
      'MALFORMED_JSON',
      'NESTING_TOO_DEEP',
      'MISSING_PRODUCER_IDENTITY',
      'UNKNOWN_PRODUCER',
    ] as const) {
      const draft = buildRejectionDraft({ reason, rawBody, parsed: parsed() });
      expect(draft.redactedPayload).toBeNull();
    }
  });

  it('retains a masked array payload but no root event/batch identity', () => {
    const draft = buildRejectionDraft({
      reason: 'BATCH_SEQUENCE_OUT_OF_RANGE',
      rawBody,
      parsed: [1, 2] as JsonValue,
    });
    expect(draft.redactedPayload).toEqual([1, 2]);
    expect(draft.eventId).toBeNull();
    expect(draft.batchId).toBeNull();
  });

  it('treats empty optional metadata as absent', () => {
    const draft = buildRejectionDraft({
      reason: 'MISSING_PRODUCER_IDENTITY',
      rawBody,
      producerId: '',
      brokerUserId: null,
      amqpMessageId: '',
    });
    expect(draft.producerId).toBeNull();
    expect(draft.brokerUserId).toBeNull();
    expect(draft.amqpMessageId).toBeNull();
  });

  it('keeps no raw body field', () => {
    const draft = buildRejectionDraft({ reason: 'MALFORMED_JSON', rawBody });
    expect(Object.keys(draft)).not.toContain('rawBody');
    expect(JSON.stringify(draft)).not.toContain('{"eventId":"x"}');
  });
});

describe('formatValidationDetail', () => {
  it('returns null for absent or empty detail', () => {
    expect(formatValidationDetail(undefined)).toBeNull();
    expect(formatValidationDetail([])).toBeNull();
  });

  it('formats bounded paths and keywords without values', () => {
    const detail = Array.from({ length: 12 }, (_, index) => ({
      path: `/field${index}`,
      keyword: 'type',
    }));
    const formatted = formatValidationDetail(detail);
    expect(formatted).not.toBeNull();
    expect(formatted?.split('; ')).toHaveLength(10);
    expect(formatted).not.toContain('secret');
  });

  it('bounds the total diagnostic length', () => {
    const formatted = formatValidationDetail([
      { path: `/${'x'.repeat(5000)}`, keyword: 'type' },
    ]);
    expect(formatted?.length).toBe(2048);
  });
});
