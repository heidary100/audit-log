import { Query, Controller, Get, Param } from '@nestjs/common';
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
  list(@Query() raw: RawQuery): Promise<EventPage> {
    return this.events.list(parseListEventsQuery(raw));
  }

  @Get(':eventId')
  detail(@Param('eventId') rawEventId: string): Promise<StoredEventEnvelope> {
    return this.events.get(parseEventIdPath(rawEventId));
  }
}
