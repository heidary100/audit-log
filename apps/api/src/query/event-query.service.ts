import { Inject, Injectable } from '@nestjs/common';
import type { AuditReadScopeGrant } from '../auth/principal-request.js';
import { badRequest, forbidden, notFound } from '../http/problem-details.js';
import { rethrowQueryDatabaseError } from './database-errors.js';
import { CursorCodec } from './cursor.js';
import {
  findStoredEvent,
  listEvents,
  resolveEventAnchor,
  type StoredEventEnvelope,
} from './event-query-repository.js';
import { QUERY_DB } from './query.tokens.js';
import type { ListEventsQuery } from './query-params.js';
import type { QueryDatabase } from './sql-database.js';

export interface EventPage {
  readonly items: StoredEventEnvelope[];
  readonly nextCursor: string | null;
}

export interface EventQueryConfig {
  readonly visibilityLagSeconds: number;
  readonly requireExplicitScope?: boolean;
}

function resolveAllowedProducerIds(
  scope: AuditReadScopeGrant | undefined,
  requireExplicitScope: boolean | undefined,
): readonly string[] | undefined {
  if (scope === undefined) {
    if (requireExplicitScope) {
      throw forbidden();
    }
    return undefined;
  }
  return scope.mode === 'scoped' ? scope.allowedProducerIds : undefined;
}

/** Thin orchestration: scope enforcement, cursor binding, anchor resolution, page assembly. */
@Injectable()
export class EventQueryService {
  constructor(
    @Inject(QUERY_DB) private readonly db: QueryDatabase,
    @Inject(CursorCodec) private readonly cursor: CursorCodec,
    @Inject('EVENT_QUERY_CONFIG') private readonly config: EventQueryConfig,
  ) {}

  async list(query: ListEventsQuery, scope?: AuditReadScopeGrant): Promise<EventPage> {
    const allowedProducerIds = resolveAllowedProducerIds(
      scope,
      this.config.requireExplicitScope,
    );
    if (
      allowedProducerIds !== undefined &&
      query.producerId !== undefined &&
      !allowedProducerIds.includes(query.producerId)
    ) {
      throw forbidden();
    }

    try {
      let anchor: { sortTimestamp: string; id: string } | undefined;
      if (query.cursor !== undefined) {
        const verified = this.cursor.verify(query.cursor, query, allowedProducerIds);
        const id = await resolveEventAnchor(this.db, verified.eventId, allowedProducerIds);
        if (id === undefined) {
          throw badRequest('The cursor anchor no longer exists.');
        }
        anchor = { sortTimestamp: verified.sortTimestamp, id };
      }

      const result = await listEvents(
        this.db,
        query,
        this.config.visibilityLagSeconds,
        anchor,
        allowedProducerIds,
      );
      const last = result.rows[result.rows.length - 1];
      const nextCursor =
        result.hasMore && last !== undefined
          ? this.cursor.issue(
              query,
              query.order === 'occurredAt.desc' ? last.occurredAt : last.receivedAt,
              last.eventId,
              allowedProducerIds,
            )
          : null;

      return { items: result.items, nextCursor };
    } catch (error) {
      rethrowQueryDatabaseError(error);
    }
  }

  async get(eventId: string, scope?: AuditReadScopeGrant): Promise<StoredEventEnvelope> {
    const allowedProducerIds = resolveAllowedProducerIds(
      scope,
      this.config.requireExplicitScope,
    );
    try {
      const event = await findStoredEvent(this.db, eventId, allowedProducerIds);
      if (event === undefined) {
        throw notFound('The event was not found in hot storage.');
      }
      return event;
    } catch (error) {
      rethrowQueryDatabaseError(error);
    }
  }
}
