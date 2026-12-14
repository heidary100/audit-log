import { Prisma } from '../generated/prisma/client.js';
import type { JsonValue } from '../validation/json.js';
import type { ListEventsQuery } from './query-params.js';
import type { QueryDatabase } from './sql-database.js';

export interface StoredEventEnvelope {
  readonly receivedAt: string;
  readonly producerId: string;
  readonly redactionApplied: boolean;
  readonly redactedPaths: string[];
  readonly event: JsonValue;
}

export interface QueryEventRow {
  readonly eventId: string;
  readonly producerId: string;
  readonly receivedAt: string;
  readonly occurredAt: string;
  readonly redactedPaths: string[];
  readonly event: JsonValue;
}

export interface EventListResult {
  readonly items: StoredEventEnvelope[];
  readonly rows: QueryEventRow[];
  readonly hasMore: boolean;
}

const EVENT_PROJECTION = `
  "eventId" AS "eventId",
  "producerId" AS "producerId",
  to_char("receivedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "receivedAt",
  to_char("occurredAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "occurredAt",
  "redactedPaths" AS "redactedPaths",
  "event" AS "event"
`;

function filterClauses(query: ListEventsQuery): Prisma.Sql[] {
  const clauses: Prisma.Sql[] = [];

  if (query.from !== undefined) {
    clauses.push(Prisma.sql`"occurredAt" >= ${query.from}::timestamptz`);
  }
  if (query.to !== undefined) {
    clauses.push(Prisma.sql`"occurredAt" <= ${query.to}::timestamptz`);
  }
  if (query.receivedFrom !== undefined) {
    clauses.push(Prisma.sql`"receivedAt" >= ${query.receivedFrom}::timestamptz`);
  }
  if (query.receivedTo !== undefined) {
    clauses.push(Prisma.sql`"receivedAt" <= ${query.receivedTo}::timestamptz`);
  }
  if (query.category !== undefined) {
    clauses.push(Prisma.sql`"category" = ${query.category}::"EventCategory"`);
  }
  if (query.action !== undefined) {
    clauses.push(Prisma.sql`"action" = ${query.action}::"EventAction"`);
  }
  if (query.outcome !== undefined) {
    clauses.push(Prisma.sql`"outcome" = ${query.outcome}::"EventOutcome"`);
  }
  if (query.producerId !== undefined) {
    clauses.push(Prisma.sql`"producerId" = ${query.producerId}`);
  }
  if (query.sourceProduct !== undefined) {
    clauses.push(Prisma.sql`"sourceProduct" = ${query.sourceProduct}`);
  }
  if (query.sourceEnvironment !== undefined) {
    clauses.push(
      Prisma.sql`"sourceEnvironment" = ${query.sourceEnvironment}::"SourceEnvironment"`,
    );
  }
  if (query.actorType !== undefined) {
    clauses.push(Prisma.sql`"actorType" = ${query.actorType}::"ActorType"`);
  }
  if (query.actorId !== undefined) {
    clauses.push(Prisma.sql`"actorId" = ${query.actorId}`);
  }
  if (query.entityType !== undefined) {
    clauses.push(Prisma.sql`"entityType" = ${query.entityType}`);
  }
  if (query.entityId !== undefined) {
    clauses.push(Prisma.sql`"entityId" = ${query.entityId}`);
  }
  if (query.batchId !== undefined) {
    clauses.push(Prisma.sql`"batchId" = ${query.batchId}::uuid`);
  }
  if (query.requestId !== undefined) {
    clauses.push(Prisma.sql`"requestId" = ${query.requestId}`);
  }
  if (query.correlationId !== undefined) {
    clauses.push(Prisma.sql`"correlationId" = ${query.correlationId}`);
  }

  return clauses;
}

export interface CursorAnchor {
  readonly sortTimestamp: string;
  readonly id: string;
}

export function producerScopeClause(
  allowedProducerIds: readonly string[] | undefined,
): Prisma.Sql | undefined {
  if (allowedProducerIds === undefined) {
    return undefined;
  }
  if (allowedProducerIds.length === 0) {
    return Prisma.sql`FALSE`;
  }
  return Prisma.sql`"producerId" IN (${Prisma.join(allowedProducerIds)})`;
}

export function buildListEventsSql(
  query: ListEventsQuery,
  visibilityLagSeconds: number,
  anchor: CursorAnchor | undefined,
  allowedProducerIds?: readonly string[],
): Prisma.Sql {
  const clauses = [Prisma.sql`"occurredAt" IS NOT NULL`, ...filterClauses(query)];
  const scopeClause = producerScopeClause(allowedProducerIds);
  if (scopeClause !== undefined) {
    clauses.push(scopeClause);
  }

  if (query.order === 'receivedAt.asc') {
    clauses.push(
      Prisma.sql`"receivedAt" <= now() - (${visibilityLagSeconds} * interval '1 second')`,
    );
  }

  if (anchor !== undefined) {
    if (query.order === 'occurredAt.desc') {
      clauses.push(
        Prisma.sql`("occurredAt" < ${anchor.sortTimestamp}::timestamptz OR ("occurredAt" = ${anchor.sortTimestamp}::timestamptz AND id < ${anchor.id}::bigint))`,
      );
    } else {
      clauses.push(
        Prisma.sql`("receivedAt" > ${anchor.sortTimestamp}::timestamptz OR ("receivedAt" = ${anchor.sortTimestamp}::timestamptz AND id > ${anchor.id}::bigint))`,
      );
    }
  }

  const order =
    query.order === 'occurredAt.desc'
      ? Prisma.sql`"occurredAt" DESC, id DESC`
      : Prisma.sql`"receivedAt" ASC, id ASC`;

  return Prisma.sql`SELECT ${Prisma.raw(EVENT_PROJECTION)}
FROM audit_events
WHERE ${Prisma.join(clauses, '\n  AND ')}
ORDER BY ${order}
LIMIT ${query.limit + 1}`;
}

export function mapEnvelope(row: QueryEventRow): StoredEventEnvelope {
  return {
    receivedAt: row.receivedAt,
    producerId: row.producerId,
    redactionApplied: row.redactedPaths.length > 0,
    redactedPaths: row.redactedPaths,
    event: row.event,
  };
}

/** Resolve the cursor's public eventId anchor to the internal ordering id. */
export async function resolveEventAnchor(
  db: QueryDatabase,
  eventId: string,
  allowedProducerIds?: readonly string[],
): Promise<string | undefined> {
  const clauses = [Prisma.sql`"eventId" = ${eventId}::uuid`];
  const scopeClause = producerScopeClause(allowedProducerIds);
  if (scopeClause !== undefined) {
    clauses.push(scopeClause);
  }
  const rows = await db.query<{ id: string }>(
    Prisma.sql`SELECT id::text AS id FROM audit_events WHERE ${Prisma.join(clauses, ' AND ')}`,
  );
  return rows[0]?.id;
}

export async function listEvents(
  db: QueryDatabase,
  query: ListEventsQuery,
  visibilityLagSeconds: number,
  anchor: CursorAnchor | undefined,
  allowedProducerIds?: readonly string[],
): Promise<EventListResult> {
  const rows = await db.query<QueryEventRow>(
    buildListEventsSql(query, visibilityLagSeconds, anchor, allowedProducerIds),
  );
  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  return { items: pageRows.map(mapEnvelope), rows: pageRows, hasMore };
}

export async function findStoredEvent(
  db: QueryDatabase,
  eventId: string,
  allowedProducerIds?: readonly string[],
): Promise<StoredEventEnvelope | undefined> {
  const clauses = [Prisma.sql`"eventId" = ${eventId}::uuid`];
  const scopeClause = producerScopeClause(allowedProducerIds);
  if (scopeClause !== undefined) {
    clauses.push(scopeClause);
  }
  const rows = await db.query<QueryEventRow>(
    Prisma.sql`SELECT ${Prisma.raw(EVENT_PROJECTION)}
FROM audit_events
WHERE ${Prisma.join(clauses, ' AND ')}`,
  );
  const row = rows[0];
  return row === undefined ? undefined : mapEnvelope(row);
}
