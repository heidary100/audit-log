import { contentHashOf } from '../canonicalization/canonicalize.js';
import { redactAcceptedEvent } from '../redaction/redact.js';
import type { JsonObject, JsonValue } from '../validation/json.js';

export interface PreparedEvent {
  /** Normalized, validated, redacted canonical event body only. */
  readonly event: JsonObject;
  /** RFC 6901 pointers for masked values and removed identifiers. */
  readonly redactedPaths: string[];
  /** SHA-256 of the RFC 8785 canonical body. */
  readonly contentHash: Buffer;
}

/**
 * The mandatory final transformation before persistence: redaction (including
 * unresolved-identifier removal), then SHA-256 over the canonical event body.
 * `receivedAt` and `redactedPaths` are server envelope fields and are never
 * part of the hash input.
 */
export function prepareAcceptedEvent(event: JsonValue): PreparedEvent {
  const redacted = redactAcceptedEvent(event);
  return {
    event: redacted.event,
    redactedPaths: redacted.redactedPaths,
    contentHash: contentHashOf(redacted.event),
  };
}
