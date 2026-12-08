/**
 * Types mirroring the read-only query API described by
 * docs/schemas/openapi.v1.yaml and docs/schemas/event.v1.schema.json.
 *
 * Compatibility rule from the canonical contracts: response objects may gain
 * new properties and enumerations may gain new values in backward-compatible
 * releases. Clients must ignore unknown properties and tolerate unknown enum
 * values, so the enum-bearing fields below use an "open enum" type: the known
 * literals stay discoverable while any future string remains assignable.
 */

/**
 * A closed set of known literals that still accepts future string values.
 * `Record<never, never>` avoids the empty-object lint rule while keeping the
 * union open.
 */
export type OpenEnum<Known extends string> = Known | (string & Record<never, never>);

export const EVENT_ORDERINGS = ['occurredAt.desc', 'receivedAt.asc'] as const;
export type EventOrdering = OpenEnum<(typeof EVENT_ORDERINGS)[number]>;

export const EVENT_CATEGORIES = ['ENTITY', 'AUTHENTICATION'] as const;
export type EventCategory = OpenEnum<(typeof EVENT_CATEGORIES)[number]>;

export const EVENT_ACTIONS = [
  'CREATE',
  'UPDATE',
  'DELETE',
  'LOGIN',
  'LOGOUT',
] as const;
export type EventAction = OpenEnum<(typeof EVENT_ACTIONS)[number]>;

export const EVENT_OUTCOMES = ['SUCCESS', 'FAILURE'] as const;
export type EventOutcome = OpenEnum<(typeof EVENT_OUTCOMES)[number]>;

export const SOURCE_ENVIRONMENTS = [
  'production',
  'staging',
  'development',
] as const;
export type SourceEnvironment = OpenEnum<(typeof SOURCE_ENVIRONMENTS)[number]>;

export const ACTOR_TYPES = ['USER', 'SERVICE', 'UNRESOLVED'] as const;
export type ActorType = OpenEnum<(typeof ACTOR_TYPES)[number]>;

export const BATCH_STATUSES = [
  'IN_PROGRESS',
  'INCOMPLETE',
  'COMPLETE',
  'INTEGRITY_ERROR',
] as const;
export type BatchStatus = OpenEnum<(typeof BATCH_STATUSES)[number]>;

export const BATCH_OVERALL_OUTCOMES = ['SUCCESS', 'PARTIAL', 'FAILURE'] as const;
export type BatchOverallOutcome = OpenEnum<
  (typeof BATCH_OVERALL_OUTCOMES)[number]
>;

export const BATCH_INTEGRITY_CODES = [
  'INCONSISTENT_DECLARED_TOTAL',
  'INCONSISTENT_SOURCE',
  'OBSERVED_EXCEEDS_DECLARED',
  'DUPLICATE_SEQUENCE',
  'SEQUENCE_OUT_OF_RANGE',
  'REJECTED_ITEMS',
] as const;
export type BatchIntegrityCode = OpenEnum<
  (typeof BATCH_INTEGRITY_CODES)[number]
>;

/** Canonical patterns copied from the contracts and asserted by the parity test. */
export const PRODUCER_ID_PATTERN = '^[a-z0-9][a-z0-9-]{0,63}$';
export const PRODUCT_PATTERN = '^[a-z0-9][a-z0-9-]{0,63}$';
export const ENTITY_TYPE_PATTERN = '^[a-z0-9][a-z0-9-]{0,63}$';
export const UUID_PATTERN =
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
export const TIMESTAMP_PATTERN =
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,9})?(Z|[+-][0-9]{2}:[0-9]{2})$';

export const LIMIT_MIN = 1;
export const LIMIT_MAX = 200;
export const DEFAULT_LIMIT = 50;
export const CURSOR_MIN_LENGTH = 1;
export const CURSOR_MAX_LENGTH = 512;
export const ACTOR_ID_MIN_LENGTH = 1;
export const ACTOR_ID_MAX_LENGTH = 255;
export const ENTITY_ID_MIN_LENGTH = 1;
export const ENTITY_ID_MAX_LENGTH = 255;
export const TRACE_REF_MIN_LENGTH = 1;
export const TRACE_REF_MAX_LENGTH = 128;
export const PRODUCER_ID_MIN_LENGTH = 1;
export const PRODUCER_ID_MAX_LENGTH = 64;
export const ENTITY_TYPE_MIN_LENGTH = 1;
export const ENTITY_TYPE_MAX_LENGTH = 64;
export const PRODUCT_MIN_LENGTH = 1;
export const PRODUCT_MAX_LENGTH = 64;
export const TIMESTAMP_MAX_LENGTH = 40;

/**
 * The exact set of `GET /v1/events` query parameter names in the canonical
 * OpenAPI document. Order is irrelevant; the parity test compares sets.
 */
export const EVENT_QUERY_PARAM_NAMES = [
  'order',
  'from',
  'to',
  'receivedFrom',
  'receivedTo',
  'category',
  'action',
  'outcome',
  'producerId',
  'sourceProduct',
  'sourceEnvironment',
  'actorType',
  'actorId',
  'entityType',
  'entityId',
  'batchId',
  'requestId',
  'correlationId',
  'limit',
  'cursor',
] as const;
export type EventQueryParamName = (typeof EVENT_QUERY_PARAM_NAMES)[number];

export interface Actor {
  type: ActorType;
  id?: string | null;
  identifier?: string;
  displayName?: string;
}

export interface Entity {
  type: string;
  id?: string | null;
  label?: string;
}

export interface Change {
  before?: unknown;
  after?: unknown;
  attempted?: unknown;
}

export interface EventError {
  code: string;
  /** Optional in the canonical contract: show the code without inventing one. */
  message?: string;
}

export interface BatchReference {
  batchId: string;
  sequence: number;
  total: number;
}

/** The canonical event (event.v1.schema.json), as returned inside the envelope. */
export interface AuditEvent {
  schemaVersion: string;
  eventId: string;
  occurredAt: string;
  source: { product: string; environment: SourceEnvironment };
  category: EventCategory;
  action: EventAction;
  outcome: EventOutcome;
  actor?: Actor;
  entity?: Entity | null;
  change?: Change | null;
  context?: Record<string, unknown>;
  error?: EventError | null;
  batch?: BatchReference | null;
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

export interface BatchIntegrityIssue {
  code: BatchIntegrityCode;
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

/**
 * Query parameters for GET /v1/events (filters and cursor pagination).
 * The non-canonical identifier-search parameter is intentionally absent: it is
 * not a canonical query parameter and the console must never send it.
 */
export interface ListEventsParams {
  order?: EventOrdering;
  from?: string;
  to?: string;
  receivedFrom?: string;
  receivedTo?: string;
  category?: EventCategory;
  action?: EventAction;
  outcome?: EventOutcome;
  producerId?: string;
  sourceProduct?: string;
  sourceEnvironment?: SourceEnvironment;
  actorType?: ActorType;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  batchId?: string;
  requestId?: string;
  correlationId?: string;
  limit?: number;
  cursor?: string;
}
