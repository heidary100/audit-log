/**
 * Types mirroring the read-only query API described by
 * docs/schemas/openapi.v1.yaml. These are intentionally a pragmatic subset:
 * clients must ignore unknown properties and tolerate unknown enum values, so
 * open-ended fields are typed as `string` and unknown keys are preserved.
 */

export interface Actor {
  type: string;
  id?: string | null;
  identifier?: string;
}

export interface Entity {
  type: string;
  id: string;
  name?: string;
}

export interface Change {
  before?: unknown;
  after?: unknown;
  attempted?: unknown;
}

export interface EventError {
  code: string;
  message: string;
}

export interface BatchReference {
  id: string;
  sequence: number;
  total: number;
}

/** The canonical event (event.v1.schema.json), as returned inside the envelope. */
export interface AuditEvent {
  schemaVersion: string;
  eventId: string;
  occurredAt: string;
  source: { product: string; environment: string };
  category: string;
  action: string;
  outcome: string;
  actor?: Actor;
  entity?: Entity;
  change?: Change;
  context?: Record<string, unknown>;
  error?: EventError;
  batch?: BatchReference;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Server envelope around one stored event (StoredEvent in the OpenAPI file). */
export interface StoredEvent {
  receivedAt: string;
  producerId: string;
  redactionApplied: boolean;
  redactedPaths: string[];
  event: AuditEvent;
}

export interface EventPage {
  items: StoredEvent[];
  nextCursor: string | null;
}

export type BatchStatus =
  | 'IN_PROGRESS'
  | 'INCOMPLETE'
  | 'COMPLETE'
  | 'INTEGRITY_ERROR';

export type BatchOverallOutcome = 'SUCCESS' | 'PARTIAL' | 'FAILURE';

export interface BatchIntegrityIssue {
  code: string;
  count: number;
  detail?: string;
}

export interface BatchResult {
  producerId: string;
  batchId: string;
  status: BatchStatus;
  declaredTotal: number | null;
  observedCount: number;
  succeededCount: number;
  failedCount: number;
  missingCount: number | null;
  overallOutcome: BatchOverallOutcome | null;
  integrityIssues: BatchIntegrityIssue[];
  firstOccurredAt?: string | null;
  lastOccurredAt?: string | null;
  firstReceivedAt?: string | null;
  lastReceivedAt?: string | null;
}

/** Query parameters for GET /v1/events (filters and cursor pagination). */
export interface ListEventsParams {
  order?: 'occurredAt.desc' | 'receivedAt.asc';
  from?: string;
  to?: string;
  receivedFrom?: string;
  receivedTo?: string;
  category?: string;
  action?: string;
  outcome?: string;
  producerId?: string;
  sourceProduct?: string;
  sourceEnvironment?: string;
  actorType?: string;
  actorId?: string;
  actorIdentifier?: string;
  entityType?: string;
  entityId?: string;
  batchId?: string;
  requestId?: string;
  correlationId?: string;
  limit?: number;
  cursor?: string;
}
