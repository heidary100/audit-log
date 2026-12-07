import { Inject, Injectable } from '@nestjs/common';
import { badRequest, notFound } from '../http/problem-details.js';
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
}

/** Thin orchestration: cursor binding, anchor resolution, page assembly. */
@Injectable()
export class EventQueryService {
  constructor(
    @Inject(QUERY_DB) private readonly db: QueryDatabase,
    @Inject(CursorCodec) private readonly cursor: CursorCodec,
    @Inject('EVENT_QUERY_CONFIG') private readonly config: EventQueryConfig,
  ) {}

  async list(query: ListEventsQuery): Promise<EventPage> {
    try {
      let anchor: { sortTimestamp: string; id: string } | undefined;
      if (query.cursor !== undefined) {
        const verified = this.cursor.verify(query.cursor, query);
        const id = await resolveEventAnchor(this.db, verified.eventId);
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
      );
      const last = result.rows[result.rows.length - 1];
      const nextCursor =
        result.hasMore && last !== undefined
          ? this.cursor.issue(
              query,
              query.order === 'occurredAt.desc' ? last.occurredAt : last.receivedAt,
              last.eventId,
            )
          : null;

      return { items: result.items, nextCursor };
    } catch (error) {
      rethrowQueryDatabaseError(error);
    }
  }

  async get(eventId: string): Promise<StoredEventEnvelope> {
    try {
      const event = await findStoredEvent(this.db, eventId);
      if (event === undefined) {
        throw notFound('The event was not found in hot storage.');
      }
      return event;
    } catch (error) {
      rethrowQueryDatabaseError(error);
    }
  }
}
