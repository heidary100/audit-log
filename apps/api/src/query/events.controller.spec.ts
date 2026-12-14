import { describe, expect, it, vi } from 'vitest';
import { EventsController } from './events.controller.js';
import type { EventQueryService } from './event-query.service.js';

function controller(): {
  events: EventsController;
  list: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
} {
  const list = vi.fn(async () => ({ items: [], nextCursor: null }));
  const get = vi.fn(async () => ({ producerId: 'admin-console' }));
  return {
    events: new EventsController({ list, get } as unknown as EventQueryService),
    list,
    get,
  };
}

const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';

describe('EventsController', () => {
  it('parses the list query before calling the service and forwards scope grant', async () => {
    const { events, list } = controller();
    await events.list({ order: 'receivedAt.asc', limit: '10' });
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ order: 'receivedAt.asc', limit: 10 }),
      undefined,
    );
    const scoped = { mode: 'scoped', allowedProducerIds: ['pilot-a'] } as const;
    await events.list(
      { order: 'occurredAt.desc', limit: '5' },
      { auditReadScope: scoped } as never,
    );
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ order: 'occurredAt.desc', limit: 5 }),
      scoped,
    );
  });

  it('rejects an invalid list query before the service is called', async () => {
    const { events, list } = controller();
    expect(() => events.list({ actorIdentifier: 'x' })).toThrow(/Unknown query parameter/);
    expect(list).not.toHaveBeenCalled();
  });

  it('parses the detail path before calling the service and forwards scope grant', async () => {
    const { events, get } = controller();
    await events.detail(UUID);
    expect(get).toHaveBeenCalledWith(UUID, undefined);
    const scoped = { mode: 'scoped', allowedProducerIds: ['pilot-a'] } as const;
    await events.detail(UUID, { auditReadScope: scoped } as never);
    expect(get).toHaveBeenLastCalledWith(UUID, scoped);
    expect(() => events.detail('NOT-A-UUID')).toThrow(/canonical lowercase UUID/);
    expect(get).toHaveBeenCalledTimes(2);
  });
});
