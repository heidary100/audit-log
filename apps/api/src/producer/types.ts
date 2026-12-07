export interface ReturnedMessage {
  readonly messageId: string | undefined;
  readonly body: Buffer;
}

export interface ProducerPublishOptions {
  readonly deliveryMode?: number;
  readonly contentType?: string;
  readonly messageId?: string;
  readonly userId?: string;
  readonly mandatory?: boolean;
  readonly persistent?: boolean;
  readonly headers?: Record<string, unknown>;
}

export interface ProducerChannel {
  publish(
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: ProducerPublishOptions,
    callback: (error?: Error) => void,
  ): boolean;
  onReturn(handler: (message: ReturnedMessage) => void): void;
  onDrain(handler: () => void): void;
  onClose(handler: () => void): void;
  close(): Promise<void>;
}

export interface ProducerConnection {
  readonly channel: ProducerChannel;
  close(): Promise<void>;
}

export interface ProducerAdapter {
  connect(url: string): Promise<ProducerConnection>;
}
