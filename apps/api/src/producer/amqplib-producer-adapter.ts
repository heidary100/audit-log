import { connect, type ChannelModel, type ConfirmChannel, type Message } from 'amqplib';
import type {
  ProducerAdapter,
  ProducerChannel,
  ProducerConnection,
  ReturnedMessage,
} from './types.js';

type ConnectFunction = typeof connect;

class AmqplibProducerChannel implements ProducerChannel {
  private readonly channel: ConfirmChannel;

  constructor(channel: ConfirmChannel) {
    this.channel = channel;
  }

  publish(
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: Parameters<ProducerChannel['publish']>[3],
    callback: (error?: Error) => void,
  ): boolean {
    return this.channel.publish(exchange, routingKey, content, options, (error) => {
      callback(error === null || error === undefined ? undefined : (error as Error));
    });
  }

  onReturn(handler: (message: ReturnedMessage) => void): void {
    this.channel.on('return', (message: Message) => {
      handler({
        messageId:
          typeof message.properties.messageId === 'string'
            ? message.properties.messageId
            : undefined,
        body: message.content,
      });
    });
  }

  onDrain(handler: () => void): void {
    this.channel.on('drain', handler);
  }

  onClose(handler: () => void): void {
    this.channel.on('close', handler);
  }

  async close(): Promise<void> {
    await this.channel.close();
  }
}

class AmqplibProducerConnection implements ProducerConnection {
  readonly channel: ProducerChannel;
  private readonly model: ChannelModel;

  constructor(model: ChannelModel, channel: ProducerChannel) {
    this.model = model;
    this.channel = channel;
  }

  async close(): Promise<void> {
    await this.model.close();
  }
}

export function createAmqplibProducerAdapter(
  connectFn: ConnectFunction = connect,
): ProducerAdapter {
  return {
    async connect(url: string): Promise<ProducerConnection> {
      const model = await connectFn(url);
      const confirm = await model.createConfirmChannel();
      return new AmqplibProducerConnection(model, new AmqplibProducerChannel(confirm));
    },
  };
}
