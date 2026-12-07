import type { ChannelModel, ConfirmChannel, Message } from 'amqplib';
import { describe, expect, it, vi } from 'vitest';
import { createAmqplibProducerAdapter } from './amqplib-producer-adapter.js';

function fakeConfirmChannel() {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const channel = {
    publish: vi.fn(
      (
        _exchange: string,
        _routingKey: string,
        _content: Buffer,
        _options: unknown,
        callback: (error?: Error | null) => void,
      ) => {
        callback(null);
        return true;
      },
    ),
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, handler);
      return channel;
    }),
    close: vi.fn(async () => undefined),
  };
  return {
    channel: channel as unknown as ConfirmChannel,
    mock: channel,
    emit: (event: string, ...args: unknown[]) => handlers.get(event)?.(...args),
  };
}

function fakeModel(channel: ConfirmChannel) {
  const model = {
    createConfirmChannel: vi.fn(async () => channel),
    close: vi.fn(async () => undefined),
  };
  return { model: model as unknown as ChannelModel, mock: model };
}

describe('createAmqplibProducerAdapter', () => {
  it('connects, creates a confirm channel and maps publish/return events', async () => {
    const fake = fakeConfirmChannel();
    const model = fakeModel(fake.channel);
    const connectFn = vi.fn(async () => model.model);
    const adapter = createAmqplibProducerAdapter(connectFn as never);

    const connection = await adapter.connect('amqp://producer');
    expect(connectFn).toHaveBeenCalledWith('amqp://producer');

    const callback = vi.fn();
    expect(
      connection.channel.publish('audit.events', 'audit.event.v1', Buffer.from('x'), {}, callback),
    ).toBe(true);
    expect(callback).toHaveBeenCalledWith(undefined);

    const returned: { messageId?: string | undefined; body: Buffer }[] = [];
    connection.channel.onReturn((message) => returned.push(message));
    const message = {
      content: Buffer.from('returned'),
      properties: { messageId: 'm-1' },
    } as Message;
    fake.emit('return', message);
    expect(returned).toEqual([{ messageId: 'm-1', body: Buffer.from('returned') }]);

    fake.emit('return', { content: Buffer.from('x'), properties: { messageId: 1 } } as never);
    expect(returned[1]?.messageId).toBeUndefined();

    const drain = vi.fn();
    const close = vi.fn();
    connection.channel.onDrain(drain);
    connection.channel.onClose(close);
    fake.emit('drain');
    fake.emit('close');
    expect(drain).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();

    await connection.channel.close();
    await connection.close();
    expect(fake.mock.close).toHaveBeenCalledOnce();
    expect(model.mock.close).toHaveBeenCalledOnce();
  });

  it('passes a negative confirm as an Error', async () => {
    const fake = fakeConfirmChannel();
    fake.mock.publish.mockImplementationOnce((...args: unknown[]) => {
      const callback = args[4] as (error?: Error) => void;
      callback(new Error('nack'));
      return false;
    });
    const model = fakeModel(fake.channel);
    const adapter = createAmqplibProducerAdapter(vi.fn(async () => model.model) as never);
    const connection = await adapter.connect('amqp://x');
    const callback = vi.fn();
    connection.channel.publish('e', 'k', Buffer.from('x'), {}, callback);
    expect(callback).toHaveBeenCalledWith(new Error('nack'));
  });

  it('creates an adapter with the default connector', () => {
    expect(createAmqplibProducerAdapter()).toBeDefined();
  });
});
