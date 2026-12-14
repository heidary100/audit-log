import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/principal-request.js';
import { EventQueryService, type EventPage } from './event-query.service.js';
import type { StoredEventEnvelope } from './event-query-repository.js';
import {
  parseEventIdPath,
  parseListEventsQuery,
  type RawQuery,
} from './query-params.js';

@Controller('v1/events')
export class EventsController {
  constructor(private readonly events: EventQueryService) {}

  @Get()
  list(@Query() raw: RawQuery, @Req() request?: AuthenticatedRequest): Promise<EventPage> {
    return this.events.list(parseListEventsQuery(raw), request?.auditReadScope);
  }

  @Get(':eventId')
  detail(
    @Param('eventId') rawEventId: string,
    @Req() request?: AuthenticatedRequest,
  ): Promise<StoredEventEnvelope> {
    return this.events.get(parseEventIdPath(rawEventId), request?.auditReadScope);
  }
}
