import { sha256Digest } from '../canonicalization/canonicalize.js';
import { redactRejectionPayload } from '../redaction/redact.js';
import type { RejectionReason, ValidationDetail } from '../validation/errors.js';
import { isCanonicalUuid } from '../validation/contract.js';
import { isJsonObject, type JsonValue } from '../validation/json.js';
import {
  computeRejectionKey,
  type RejectionRecord,
} from '../persistence/rejection-repository.js';

const MAX_DETAIL_ENTRIES = 10;
const MAX_DETAIL_LENGTH = 2048;

/** Reasons that occur before a parseable payload can exist: always hash-only. */
const HASH_ONLY_REASONS = new Set<RejectionReason>([
  'PAYLOAD_TOO_LARGE',
  'MALFORMED_JSON',
  'NESTING_TOO_DEEP',
  'MISSING_PRODUCER_IDENTITY',
  'UNKNOWN_PRODUCER',
]);

export interface RejectionSource {
  readonly reason: RejectionReason;
  readonly rawBody: Uint8Array;
  /** Present only when strict parsing produced a value. */
  readonly parsed?: JsonValue | undefined;
  readonly producerId?: string | null | undefined;
  readonly brokerUserId?: string | null | undefined;
  readonly amqpMessageId?: string | null | undefined;
  readonly detail?: readonly ValidationDetail[] | undefined;
}

function nullable(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === '' ? null : value;
}

function canonicalUuidField(value: JsonValue, key: string): string | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const candidate = value[key];
  return typeof candidate === 'string' && isCanonicalUuid(candidate) ? candidate : null;
}

function batchIdField(value: JsonValue): string | null {
  if (!isJsonObject(value)) {
    return null;
  }
  const batch = value['batch'];
  if (!isJsonObject(batch)) {
    return null;
  }
  const batchId = batch['batchId'];
  return typeof batchId === 'string' && isCanonicalUuid(batchId) ? batchId : null;
}

/** Bounded, value-free diagnostic detail: paths and keywords only. */
export function formatValidationDetail(
  detail: readonly ValidationDetail[] | undefined,
): string | null {
  if (detail === undefined || detail.length === 0) {
    return null;
  }
  const formatted = detail
    .slice(0, MAX_DETAIL_ENTRIES)
    .map((item) => `${item.path} ${item.keyword}`)
    .join('; ');
  return formatted.slice(0, MAX_DETAIL_LENGTH);
}

/**
 * Build the safe rejection row. Body SHA-256 and size are always present; a
 * parseable object/array payload is recursively masked (including R-01),
 * while scalar/malformed/oversized/too-deep payloads stay hash-only. Raw
 * bytes are never part of the record.
 */
export function buildRejectionDraft(source: RejectionSource): RejectionRecord {
  const bodySha256 = sha256Digest(source.rawBody);
  const payload = HASH_ONLY_REASONS.has(source.reason)
    ? { redactedPayload: null, paths: [] }
    : redactRejectionPayload(source.parsed);

  return {
    reason: source.reason,
    detail: formatValidationDetail(source.detail),
    producerId: nullable(source.producerId),
    brokerUserId: nullable(source.brokerUserId),
    amqpMessageId: nullable(source.amqpMessageId),
    eventId: source.parsed === undefined ? null : canonicalUuidField(source.parsed, 'eventId'),
    batchId: source.parsed === undefined ? null : batchIdField(source.parsed),
    bodySha256,
    bodySize: source.rawBody.byteLength,
    redactedPayload: payload.redactedPayload,
    rejectionKey: computeRejectionKey({
      principal: nullable(source.brokerUserId),
      messageId: nullable(source.amqpMessageId),
      rawBodySha256: bodySha256,
    }),
  };
}
