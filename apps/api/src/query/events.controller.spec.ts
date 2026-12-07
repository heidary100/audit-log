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
  it('parses the list query before calling the service', async () => {
    const { events, list } = controller();
    await events.list({ order: 'receivedAt.asc', limit: '10' });
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ order: 'receivedAt.asc', limit: 10 }),
    );
  });

  it('rejects an invalid list query before the service is called', async () => {
    const { events, list } = controller();
    expect(() => events.list({ actorIdentifier: 'x' })).toThrow(/Unknown query parameter/);
    expect(list).not.toHaveBeenCalled();
  });

  it('parses the detail path before calling the service', async () => {
    const { events, get } = controller();
    await events.detail(UUID);
    expect(get).toHaveBeenCalledWith(UUID);
    expect(() => events.detail('NOT-A-UUID')).toThrow(/canonical lowercase UUID/);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
