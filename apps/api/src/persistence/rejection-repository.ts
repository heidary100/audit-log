import { createHash } from 'node:crypto';
import type { RejectionReason } from '../validation/errors.js';
import type { JsonValue } from '../validation/json.js';
import {
  classifySqlState,
  readDatabaseError,
  type PersistenceFailureClass,
} from './database-errors.js';
import type { Queryable } from './queryable.js';

export const REJECTION_KEY_CONSTRAINT = 'ingestion_rejections_rejectionKey_key';
export const REJECTION_KEY_DOMAIN = Buffer.from('audit-rejection:v1', 'utf8');
export const MISSING_COMPONENT_TAG = 0x02;
export const PRESENT_COMPONENT_TAG = 0x01;

export interface RejectionKeyInput {
  readonly principal?: string | null;
  readonly messageId?: string | null;
  readonly rawBodySha256: Buffer;
}

export interface RejectionRecord {
  readonly reason: RejectionReason;
  readonly detail: string | null;
  readonly producerId: string | null;
  readonly brokerUserId: string | null;
  readonly amqpMessageId: string | null;
  readonly eventId: string | null;
  readonly batchId: string | null;
  readonly bodySha256: Buffer;
  readonly bodySize: number;
  readonly redactedPayload: JsonValue | null;
  readonly rejectionKey: Buffer;
}

export type RejectionInsertOutcome =
  | { readonly class: 'stored'; readonly id: string; readonly receivedAt: Date }
  | { readonly class: 'duplicate'; readonly id: string; readonly receivedAt: Date }
  | { readonly class: 'dependency_unavailable'; readonly cause: string }
  | { readonly class: 'transient_failure'; readonly cause: string };

interface RejectionRow {
  readonly id: string;
  readonly receivedAt: Date;
}

function component(value: string | null | undefined): Buffer {
  if (value === null || value === undefined) {
    return Buffer.from([MISSING_COMPONENT_TAG]);
  }
  const bytes = Buffer.from(value, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length, 0);
  return Buffer.concat([Buffer.from([PRESENT_COMPONENT_TAG]), length, bytes]);
}

/**
 * Exact, unambiguous rejection identity input:
 * `audit-rejection:v1 || principalComponent || messageIdComponent || bodyHash`.
 * The reason is diagnostic and is never part of the key.
 */
export function buildRejectionKeyInput(input: RejectionKeyInput): Buffer {
  if (input.rawBodySha256.length !== 32) {
    throw new Error('rawBodySha256 must be exactly 32 bytes');
  }
  return Buffer.concat([
    REJECTION_KEY_DOMAIN,
    component(input.principal),
    component(input.messageId),
    input.rawBodySha256,
  ]);
}

export function computeRejectionKey(input: RejectionKeyInput): Buffer {
  return createHash('sha256').update(buildRejectionKeyInput(input)).digest();
}

const INSERT_REJECTION = `
INSERT INTO ingestion_rejections (
  "reason", "detail", "producerId", "brokerUserId", "amqpMessageId",
  "eventId", "batchId", "bodySha256", "bodySize", "redactedPayload",
  "rejectionKey"
) VALUES (
  $1::"RejectionReason", $2, $3, $4, $5,
  $6, $7::uuid, $8, $9, $10::jsonb,
  $11
)
ON CONFLICT ("rejectionKey") DO NOTHING
RETURNING id::text AS id, "receivedAt"
`;

const SELECT_REJECTION_BY_KEY = `
SELECT id::text AS id, "receivedAt"
FROM ingestion_rejections
WHERE "rejectionKey" = $1
`;

function failure(error: unknown): RejectionInsertOutcome {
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
function confirmationFailure(error: unknown): RejectionInsertOutcome {
  const info = readDatabaseError(error);
  return {
    class: 'dependency_unavailable',
    cause: info?.code === undefined ? 'unknown database error' : info.code,
  };
}

async function confirmExisting(
  db: Queryable,
  rejectionKey: Buffer,
): Promise<RejectionInsertOutcome> {
  const existing = await db.query<RejectionRow>(SELECT_REJECTION_BY_KEY, [rejectionKey]);
  const row = existing.rows[0];
  if (row === undefined) {
    return {
      class: 'dependency_unavailable',
      cause: 'rejection row not found after conflict',
    };
  }
  return { class: 'duplicate', id: row.id, receivedAt: row.receivedAt };
}

async function handleInsertFailure(
  db: Queryable,
  record: RejectionRecord,
  error: unknown,
): Promise<RejectionInsertOutcome> {
  const info = readDatabaseError(error);
  if (info?.code === '23505' && info.constraint === REJECTION_KEY_CONSTRAINT) {
    try {
      return await confirmExisting(db, record.rejectionKey);
    } catch (confirmationError) {
      return confirmationFailure(confirmationError);
    }
  }
  return failure(error);
}

/**
 * Persist a classified rejection. A new row is the only path that increments
 * the caller's budget. A duplicate is returned only after the existing durable
 * row is confirmed by rejectionKey. Any write/confirmation failure returns a
 * non-acknowledgeable class so the consumer pauses.
 */
export async function insertRejection(
  db: Queryable,
  record: RejectionRecord,
): Promise<RejectionInsertOutcome> {
  try {
    const inserted = await db.query<RejectionRow>(INSERT_REJECTION, [
      record.reason,
      record.detail,
      record.producerId,
      record.brokerUserId,
      record.amqpMessageId,
      record.eventId,
      record.batchId,
      record.bodySha256,
      record.bodySize,
      record.redactedPayload === null ? null : JSON.stringify(record.redactedPayload),
      record.rejectionKey,
    ]);

    const row = inserted.rows[0];
    if (row !== undefined) {
      return { class: 'stored', id: row.id, receivedAt: row.receivedAt };
    }
    return confirmExisting(db, record.rejectionKey);
  } catch (error) {
    return handleInsertFailure(db, record, error);
  }
}
