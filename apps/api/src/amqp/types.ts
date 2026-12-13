export interface ConsumerDelivery {
  readonly body: Buffer;
  readonly messageId: string | undefined;
  readonly userId: string | undefined;
  readonly deliveryTag: number;
  readonly redelivered: boolean;
  readonly deliveryCount: number;
  /** Opaque adapter-owned message handle. */
  readonly raw?: unknown;
}

export interface ConsumerChannel {
  checkExchange(exchange: string): Promise<void>;
  checkQueue(queue: string): Promise<void>;
  prefetch(count: number): Promise<void>;
  consume(
    queue: string,
    handler: (delivery: ConsumerDelivery) => void,
    options?: { noAck?: boolean },
  ): Promise<string>;
  cancel(consumerTag: string): Promise<void>;
  ack(delivery: ConsumerDelivery): void;
  nack(delivery: ConsumerDelivery, requeue: boolean): void;
  reject(delivery: ConsumerDelivery, requeue: boolean): void;
  close(): Promise<void>;
  onClose(handler: () => void): void;
  onError(handler: (error: Error) => void): void;
  onCancel(handler: (consumerTag: string) => void): void;
}

export interface ConsumerConnection {
  createChannel(): Promise<ConsumerChannel>;
  close(): Promise<void>;
  onClose(handler: (error?: Error) => void): void;
  onError(handler: (error: Error) => void): void;
}

export interface AmqpAdapter {
  connect(url: string): Promise<ConsumerConnection>;
}
