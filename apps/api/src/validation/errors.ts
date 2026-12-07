/**
 * Validation failure model for the deterministic ingestion pipeline. A
 * rejection reason is one of the twelve documented store reasons; detail is
 * bounded, sanitized validator output (paths and keywords only).
 */

export const REJECTION_REASONS = [
  'PAYLOAD_TOO_LARGE',
  'MALFORMED_JSON',
  'NESTING_TOO_DEEP',
  'MISSING_PRODUCER_IDENTITY',
  'UNKNOWN_PRODUCER',
  'UNSUPPORTED_SCHEMA_VERSION',
  'SCHEMA_VIOLATION',
  'BATCH_SEQUENCE_OUT_OF_RANGE',
  'PRODUCT_NOT_AUTHORIZED',
  'CONFLICTING_EVENT_ID',
  'DUPLICATE_BATCH_SEQUENCE',
  'PROCESSING_FAILED',
] as const;

export type RejectionReason = (typeof REJECTION_REASONS)[number];

export interface ValidationDetail {
  /** RFC 6901 pointer or `'/'` for the document root. */
  readonly path: string;
  /** JSON Schema keyword or safe classification text. */
  readonly keyword: string;
}

/**
 * A classified, non-retryable validation failure. The message never contains
 * submitted values; it is for local diagnostics only.
 */
export class EventValidationError extends Error {
  readonly reason: RejectionReason;

  readonly detail: ValidationDetail[];

  constructor(reason: RejectionReason, message?: string, detail: ValidationDetail[] = []) {
    super(message ?? reason);
    this.name = 'EventValidationError';
    this.reason = reason;
    this.detail = detail;
  }
}
