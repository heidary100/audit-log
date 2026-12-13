import type { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { describe, expect, it, vi } from 'vitest';
import { createAmqplibConsumerAdapter } from './amqplib-consumer-adapter.js';

function fakeMessage(overrides: Partial<ConsumeMessage> = {}): ConsumeMessage {
  return {
    content: Buffer.from('body'),
    fields: {
      deliveryTag: 7,
      redelivered: true,
      exchange: 'audit.events',
      routingKey: 'audit.event.v1',
      consumerTag: 'tag',
    },
    properties: {
      messageId: 'm-1',
      userId: 'audit-producer-dev',
      headers: { 'x-delivery-count': 3 },
    },
    ...overrides,
  } as ConsumeMessage;
}

function fakeChannel() {
  let consumeCallback: ((message: ConsumeMessage | null) => void) | undefined;
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const channel = {
    checkExchange: vi.fn(async () => ({})),
    checkQueue: vi.fn(async () => ({ queue: 'queue', messageCount: 0, consumerCount: 0 })),
    prefetch: vi.fn(async () => ({})),
    consume: vi.fn(async (_queue: string, callback: (message: ConsumeMessage | null) => void) => {
      consumeCallback = callback;
      return { consumerTag: 'tag' };
    }),
    cancel: vi.fn(async () => ({ consumerTag: 'tag' })),
    ack: vi.fn(),
    nack: vi.fn(),
    reject: vi.fn(),
    close: vi.fn(async () => undefined),
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, handler);
      return channel;
    }),
  };
  return {
    channel: channel as unknown as Channel,
    mock: channel,
    deliver: (message: ConsumeMessage | null) => consumeCallback?.(message),
    emit: (event: string, ...args: unknown[]) => handlers.get(event)?.(...args),
  };
}

function fakeModel(channel: Channel) {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const model = {
    createChannel: vi.fn(async () => channel),
    close: vi.fn(async () => undefined),
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, handler);
      return model;
    }),
  };
  return {
    model: model as unknown as ChannelModel,
    mock: model,
    emit: (event: string, ...args: unknown[]) => handlers.get(event)?.(...args),
  };
}

describe('createAmqplibConsumerAdapter', () => {
  it('connects with the supplied URL and wraps the amqplib model/channel', async () => {
    const fake = fakeChannel();
    const model = fakeModel(fake.channel);
    const connectFn = vi.fn(async () => model.model);
    const adapter = createAmqplibConsumerAdapter(connectFn as never);

    const connection = await adapter.connect('amqp://consumer');
    expect(connectFn).toHaveBeenCalledWith('amqp://consumer');

    const channel = await connection.createChannel();
    await channel.checkExchange('audit.events');
    await channel.checkQueue('audit.events.ingest');
    await channel.prefetch(10);

    const received: Buffer[] = [];
    const tag = await channel.consume('audit.events.ingest', (delivery) => {
      received.push(delivery.body);
      expect(delivery.messageId).toBe('m-1');
      expect(delivery.userId).toBe('audit-producer-dev');
      expect(delivery.deliveryTag).toBe(7);
      expect(delivery.redelivered).toBe(true);
      expect(delivery.deliveryCount).toBe(3);
      channel.ack(delivery);
      channel.nack(delivery, true);
      channel.reject(delivery, true);
    });
    expect(tag).toBe('tag');
    fake.deliver(fakeMessage());
    fake.deliver(null);
    expect(received).toHaveLength(1);
    expect(fake.mock.ack).toHaveBeenCalledOnce();
    expect(fake.mock.nack).toHaveBeenCalledWith(expect.anything(), false, true);
    expect(fake.mock.reject).toHaveBeenCalledWith(expect.anything(), true);

    await channel.cancel('tag');
    await channel.close();
    await connection.close();
    expect(fake.mock.cancel).toHaveBeenCalledWith('tag');
    expect(fake.mock.close).toHaveBeenCalledOnce();
    expect(model.mock.close).toHaveBeenCalledOnce();
  });

  it('maps absent properties and an invalid delivery count', async () => {
    const fake = fakeChannel();
    const model = fakeModel(fake.channel);
    const adapter = createAmqplibConsumerAdapter(vi.fn(async () => model.model) as never);
    const channel = await (await adapter.connect('amqp://x')).createChannel();

    let deliveryCount = 0;
    let messageId: string | undefined = 'unset';
    let userId: string | undefined = 'unset';
    await channel.consume(
      'queue',
      (delivery) => {
        deliveryCount = delivery.deliveryCount;
        messageId = delivery.messageId;
        userId = delivery.userId;
      },
      { noAck: false },
    );
    fake.deliver(
      fakeMessage({
        properties: {
          messageId: 42,
          userId: 43,
          headers: { 'x-delivery-count': 'many' },
        },
      } as never),
    );
    expect(deliveryCount).toBe(1);
    expect(messageId).toBeUndefined();
    expect(userId).toBeUndefined();
  });

  it('registers channel and connection event handlers', async () => {
    const fake = fakeChannel();
    const model = fakeModel(fake.channel);
    const adapter = createAmqplibConsumerAdapter(vi.fn(async () => model.model) as never);
    const connection = await adapter.connect('amqp://x');
    const channel = await connection.createChannel();

    const close = vi.fn();
    const error = vi.fn();
    const cancel = vi.fn();
    const connectionClose = vi.fn();
    const connectionError = vi.fn();
    channel.onClose(close);
    channel.onError(error);
    channel.onCancel(cancel);
    connection.onClose(connectionClose);
    connection.onError(connectionError);

    fake.emit('close');
    fake.emit('error', new Error('channel'));
    fake.emit('cancel', { consumerTag: 'tag-1' });
    model.emit('close', new Error('connection'));
    model.emit('error', new Error('model'));

    expect(close).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith(new Error('channel'));
    expect(cancel).toHaveBeenCalledWith('tag-1');
    expect(connectionClose).toHaveBeenCalledWith(new Error('connection'));
    expect(connectionError).toHaveBeenCalledWith(new Error('model'));
  });

  it('creates an adapter with the default amqplib connector', () => {
    expect(createAmqplibConsumerAdapter()).toBeDefined();
  });
});
