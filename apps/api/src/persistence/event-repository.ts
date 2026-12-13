import type { JsonValue } from '../validation/json.js';
import {
  classifySqlState,
  readDatabaseError,
  type PersistenceFailureClass,
} from './database-errors.js';
import type { Queryable } from './queryable.js';

export const EVENT_ID_CONSTRAINT = 'audit_events_eventId_key';
export const BATCH_POSITION_CONSTRAINT = 'audit_events_producer_batch_position_key';
export const BATCH_SEQUENCE_CHECK = 'audit_events_batch_sequence_check';
export const BATCH_FIELDS_CHECK = 'audit_events_batch_fields_check';

export type EventCategoryValue = 'ENTITY' | 'AUTHENTICATION';
export type EventActionValue = 'CREATE' | 'UPDATE' | 'DELETE' | 'LOGIN' | 'LOGOUT';
export type EventOutcomeValue = 'SUCCESS' | 'FAILURE';
export type ActorTypeValue = 'USER' | 'SERVICE' | 'UNRESOLVED';
export type SourceEnvironmentValue = 'production' | 'staging' | 'development';

export interface AcceptedEventRecord {
  readonly eventId: string;
  readonly producerId: string;
  readonly contentHash: Buffer;
  readonly schemaVersion: string;
  readonly event: JsonValue;
  readonly redactedPaths: string[];
  readonly occurredAt: string;
  readonly category: EventCategoryValue;
  readonly action: EventActionValue;
  readonly outcome: EventOutcomeValue;
  readonly sourceProduct: string;
  readonly sourceEnvironment: SourceEnvironmentValue;
  readonly actorType: ActorTypeValue;
  readonly actorId: string | null;
  readonly actorIdentifier: string | null;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly requestId: string | null;
  readonly correlationId: string | null;
  readonly batchId: string | null;
  readonly batchSequence: number | null;
  readonly batchTotal: number | null;
}

export type EventRejectionReason =
  | 'CONFLICTING_EVENT_ID'
  | 'DUPLICATE_BATCH_SEQUENCE'
  | 'BATCH_SEQUENCE_OUT_OF_RANGE';

export type EventInsertOutcome =
  | { readonly class: 'accepted'; readonly id: string; readonly receivedAt: Date }
  | { readonly class: 'duplicate' }
  | { readonly class: 'rejected'; readonly reason: EventRejectionReason }
  | { readonly class: 'dependency_unavailable'; readonly cause: string }
  | { readonly class: 'transient_failure'; readonly cause: string };

interface ExistingEventRow {
  readonly eventId: string;
  readonly producerId: string;
  readonly contentHash: Buffer;
}

interface InsertedEventRow {
  readonly id: string;
  readonly receivedAt: Date;
}

const INSERT_EVENT = `
INSERT INTO audit_events (
  "eventId", "producerId", "contentHash", "schemaVersion", "event",
  "redactedPaths", "occurredAt", "category", "action", "outcome",
  "sourceProduct", "sourceEnvironment", "actorType", "actorId",
  "actorIdentifier", "actorIdentifierHmac", "entityType", "entityId",
  "requestId", "correlationId", "batchId", "batchSequence", "batchTotal"
) VALUES (
  $1::uuid, $2, $3, $4, $5::jsonb,
  $6::text[], $7::timestamptz, $8::"EventCategory", $9::"EventAction", $10::"EventOutcome",
  $11, $12::"SourceEnvironment", $13::"ActorType", $14,
  $15, NULL, $16, $17,
  $18, $19, $20::uuid, $21, $22
)
ON CONFLICT ("eventId") DO NOTHING
RETURNING id::text AS id, "receivedAt"
`;

const SELECT_EVENT_BY_ID = `
SELECT "eventId", "producerId", "contentHash"
FROM audit_events
WHERE "eventId" = $1::uuid
`;

function failure(error: unknown): EventInsertOutcome {
  const info = readDatabaseError(error);
  if (info === undefined) {
    return { class: 'dependency_unavailable', cause: 'unknown database error' };
  }
  const classification: PersistenceFailureClass = classifySqlState(info.code);
  return classification === 'transient'
    ? { class: 'transient_failure', cause: info.code }
    : { class: 'dependency_unavailable', cause: info.code };
}

/**
 * A failure while confirming an existing row is a dependency failure: the
 * conflict is known but idempotency cannot be established. It must pause, not
 * consume the transient retry budget or reach the internal-failure path.
 */
function confirmationFailure(error: unknown): EventInsertOutcome {
  const info = readDatabaseError(error);
  return {
    class: 'dependency_unavailable',
    cause: info?.code === undefined ? 'unknown database error' : info.code,
  };
}

function classifyExisting(
  existing: ExistingEventRow | undefined,
  record: AcceptedEventRecord,
): EventInsertOutcome {
  if (existing === undefined) {
    return { class: 'dependency_unavailable', cause: 'event row not found after conflict' };
  }
  const sameProducer = existing.producerId === record.producerId;
  const sameContent = Buffer.from(existing.contentHash).equals(record.contentHash);
  if (sameProducer && sameContent) {
    return { class: 'duplicate' };
  }
  return { class: 'rejected', reason: 'CONFLICTING_EVENT_ID' };
}

async function classifyByEventId(
  db: Queryable,
  record: AcceptedEventRecord,
): Promise<EventInsertOutcome> {
  const existing = await db.query<ExistingEventRow>(SELECT_EVENT_BY_ID, [record.eventId]);
  return classifyExisting(existing.rows[0], record);
}

async function recheckBatchPosition(
  db: Queryable,
  record: AcceptedEventRecord,
): Promise<EventInsertOutcome> {
  const existing = await db.query<ExistingEventRow>(SELECT_EVENT_BY_ID, [record.eventId]);
  if (existing.rows[0] === undefined) {
    return { class: 'rejected', reason: 'DUPLICATE_BATCH_SEQUENCE' };
  }
  return classifyExisting(existing.rows[0], record);
}

async function handleInsertFailure(
  db: Queryable,
  record: AcceptedEventRecord,
  error: unknown,
): Promise<EventInsertOutcome> {
  const info = readDatabaseError(error);
  if (info?.code === '23505' && info.constraint === BATCH_POSITION_CONSTRAINT) {
    try {
      return await recheckBatchPosition(db, record);
    } catch (confirmationError) {
      return confirmationFailure(confirmationError);
    }
  }
  if (info?.code === '23505' && info.constraint === EVENT_ID_CONSTRAINT) {
    try {
      return await classifyByEventId(db, record);
    } catch (confirmationError) {
      return confirmationFailure(confirmationError);
    }
  }
  if (
    info?.code === '23514' &&
    (info.constraint === BATCH_SEQUENCE_CHECK || info.constraint === BATCH_FIELDS_CHECK)
  ) {
    return { class: 'rejected', reason: 'BATCH_SEQUENCE_OUT_OF_RANGE' };
  }
  return failure(error);
}

/**
 * Insert one accepted event. `receivedAt` is assigned by the database clock.
 * A same-eventId/no-row result is re-read and classified as an idempotent
 * duplicate or CONFLICTING_EVENT_ID. A batch-index violation performs the
 * R-06 eventId re-check before it may become DUPLICATE_BATCH_SEQUENCE.
 */
export async function insertAcceptedEvent(
  db: Queryable,
  record: AcceptedEventRecord,
): Promise<EventInsertOutcome> {
  try {
    const inserted = await db.query<InsertedEventRow>(INSERT_EVENT, [
      record.eventId,
      record.producerId,
      record.contentHash,
      record.schemaVersion,
      JSON.stringify(record.event),
      record.redactedPaths,
      record.occurredAt,
      record.category,
      record.action,
      record.outcome,
      record.sourceProduct,
      record.sourceEnvironment,
      record.actorType,
      record.actorId,
      record.actorIdentifier,
      record.entityType,
      record.entityId,
      record.requestId,
      record.correlationId,
      record.batchId,
      record.batchSequence,
      record.batchTotal,
    ]);

    const row = inserted.rows[0];
    if (row !== undefined) {
      return { class: 'accepted', id: row.id, receivedAt: row.receivedAt };
    }
    return classifyByEventId(db, record);
  } catch (error) {
    return handleInsertFailure(db, record, error);
  }
}
