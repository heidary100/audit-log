import { connect, type Channel, type ChannelModel, type ConsumeMessage } from 'amqplib';
import type {
  AmqpAdapter,
  ConsumerChannel,
  ConsumerConnection,
  ConsumerDelivery,
} from './types.js';

type ConnectFunction = typeof connect;

function deliveryCount(message: ConsumeMessage): number {
  const raw = message.properties.headers?.['x-delivery-count'];
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 1;
}

function toDelivery(message: ConsumeMessage): ConsumerDelivery {
  return {
    body: message.content,
    messageId:
      typeof message.properties.messageId === 'string' ? message.properties.messageId : undefined,
    userId: typeof message.properties.userId === 'string' ? message.properties.userId : undefined,
    deliveryTag: message.fields.deliveryTag,
    redelivered: message.fields.redelivered,
    deliveryCount: deliveryCount(message),
    raw: message,
  };
}

class AmqplibConsumerChannel implements ConsumerChannel {
  private readonly channel: Channel;

  constructor(channel: Channel) {
    this.channel = channel;
  }

  async checkExchange(exchange: string): Promise<void> {
    await this.channel.checkExchange(exchange);
  }

  async checkQueue(queue: string): Promise<void> {
    await this.channel.checkQueue(queue);
  }

  async prefetch(count: number): Promise<void> {
    await this.channel.prefetch(count);
  }

  async consume(
    queue: string,
    handler: (delivery: ConsumerDelivery) => void,
    options: { noAck?: boolean } = {},
  ): Promise<string> {
    const reply = await this.channel.consume(
      queue,
      (message) => {
        if (message !== null) {
          handler(toDelivery(message));
        }
      },
      { noAck: options.noAck ?? false },
    );
    return reply.consumerTag;
  }

  async cancel(consumerTag: string): Promise<void> {
    await this.channel.cancel(consumerTag);
  }

  ack(delivery: ConsumerDelivery): void {
    this.channel.ack(delivery.raw as ConsumeMessage);
  }

  nack(delivery: ConsumerDelivery, requeue: boolean): void {
    this.channel.nack(delivery.raw as ConsumeMessage, false, requeue);
  }

  reject(delivery: ConsumerDelivery, requeue: boolean): void {
    this.channel.reject(delivery.raw as ConsumeMessage, requeue);
  }

  async close(): Promise<void> {
    await this.channel.close();
  }

  onClose(handler: () => void): void {
    this.channel.on('close', handler);
  }

  onError(handler: (error: Error) => void): void {
    this.channel.on('error', handler);
  }

  onCancel(handler: (consumerTag: string) => void): void {
    this.channel.on('cancel', ({ consumerTag }) => handler(consumerTag));
  }
}

class AmqplibConsumerConnection implements ConsumerConnection {
  private readonly model: ChannelModel;

  constructor(model: ChannelModel) {
    this.model = model;
  }

  async createChannel(): Promise<ConsumerChannel> {
    return new AmqplibConsumerChannel(await this.model.createChannel());
  }

  async close(): Promise<void> {
    await this.model.close();
  }

  onClose(handler: (error?: Error) => void): void {
    this.model.on('close', handler);
  }

  onError(handler: (error: Error) => void): void {
    this.model.on('error', handler);
  }
}

export function createAmqplibConsumerAdapter(
  connectFn: ConnectFunction = connect,
): AmqpAdapter {
  return {
    async connect(url: string): Promise<ConsumerConnection> {
      return new AmqplibConsumerConnection(await connectFn(url));
    },
  };
}
