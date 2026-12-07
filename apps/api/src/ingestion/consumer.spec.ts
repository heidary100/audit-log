import { describe, expect, it, vi } from 'vitest';
import type { AmqpAdapter, ConsumerChannel, ConsumerConnection, ConsumerDelivery } from '../amqp/types.js';
import type { IngestMetrics } from '../metrics/ingest-metrics.js';
import type { SafeLogger } from '../observability/safe-logger.js';
import type { IngestOutcome } from './message-processor.js';
import { IngestionConsumer } from './consumer.js';

function fakeMetrics(): IngestMetrics {
  return {
    recordResult: vi.fn(),
    recordRejection: vi.fn(),
    recordRejectionDuplicate: vi.fn(),
    recordRedactions: vi.fn(),
    recordProcessing: vi.fn(),
    recordReceiptLag: vi.fn(),
    recordPause: vi.fn(),
    recordDependencyOutage: vi.fn(),
    recordConnectionLossRedelivery: vi.fn(),
    recordDeliveryCount: vi.fn(),
    syncRejectionBudget: vi.fn(),
  };
}

function fakeLogger(): SafeLogger {
  return { securityAlert: vi.fn(), rejection: vi.fn(), outage: vi.fn(), query: vi.fn() };
}

function delivery(overrides: Partial<ConsumerDelivery> = {}): ConsumerDelivery {
  return {
    body: Buffer.from('{}'),
    messageId: 'm-1',
    userId: 'audit-producer-dev',
    deliveryTag: 1,
    redelivered: false,
    deliveryCount: 1,
    raw: {},
    ...overrides,
  };
}

function fakeEnvironment(label = '1') {
  let messageHandler: ((message: ConsumerDelivery) => void) | undefined;
  let closeHandler: (() => void) | undefined;
  let errorHandler: ((error: Error) => void) | undefined;
  let cancelHandler: ((tag: string) => void) | undefined;
  let connectionCloseHandler: ((error?: Error) => void) | undefined;
  let connectionErrorHandler: ((error: Error) => void) | undefined;

  const channel = {
    checkExchange: vi.fn(async () => undefined),
    checkQueue: vi.fn(async () => undefined),
    prefetch: vi.fn(async () => undefined),
    consume: vi.fn(async (_queue: string, handler: (message: ConsumerDelivery) => void) => {
      messageHandler = handler;
      return `tag-${label}`;
    }),
    cancel: vi.fn(async () => undefined),
    ack: vi.fn(),
    nack: vi.fn(),
    close: vi.fn(async () => undefined),
    onClose: vi.fn((handler: () => void) => {
      closeHandler = handler;
    }),
    onError: vi.fn((handler: (error: Error) => void) => {
      errorHandler = handler;
    }),
    onCancel: vi.fn((handler: (tag: string) => void) => {
      cancelHandler = handler;
    }),
  };

  const connection = {
    createChannel: vi.fn(async () => channel as unknown as ConsumerChannel),
    close: vi.fn(async () => undefined),
    onClose: vi.fn((handler: (error?: Error) => void) => {
      connectionCloseHandler = handler;
    }),
    onError: vi.fn((handler: (error: Error) => void) => {
      connectionErrorHandler = handler;
    }),
  };

  const adapter: AmqpAdapter = {
    connect: vi.fn(async () => connection as unknown as ConsumerConnection),
  };

  return {
    adapter,
    connection,
    channel,
    deliver: (message: ConsumerDelivery) => messageHandler?.(message),
    emitChannelClose: () => closeHandler?.(),
    emitChannelError: () => errorHandler?.(new Error('channel')),
    emitChannelCancel: (tag = `tag-${label}`) => cancelHandler?.(tag),
    emitConnectionClose: () => connectionCloseHandler?.(),
    emitConnectionError: () => connectionErrorHandler?.(new Error('connection')),
  };
}

const accepted: IngestOutcome = {
  class: 'accepted',
  eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
  receivedAt: new Date('2026-12-07T00:00:00Z'),
};

const paused: IngestOutcome = {
  class: 'paused',
  cause: '08006',
};

const hardPaused: IngestOutcome = {
  class: 'paused',
  cause: 'hard_limit',
  decision: { kind: 'hard_limit', limit: 'rows' },
};

const rateLimited: IngestOutcome = {
  class: 'paused',
  cause: 'rate_limited',
  decision: { kind: 'rate_limited', waitMs: 250 },
};

function build(
  environment: ReturnType<typeof fakeEnvironment>,
  overrides: {
    adapter?: AmqpAdapter;
    process?: () => Promise<IngestOutcome>;
    probe?: () => Promise<void>;
    metrics?: IngestMetrics;
    logger?: SafeLogger;
    sleeper?: { sleep: (ms: number) => Promise<void> };
  } = {},
) {
  const metrics = overrides.metrics ?? fakeMetrics();
  const logger = overrides.logger ?? fakeLogger();
  const sleeper = overrides.sleeper ?? { sleep: vi.fn(async () => undefined) };
  const processor = {
    process: vi.fn(overrides.process ?? (async () => accepted)),
  };
  const consumer = new IngestionConsumer({
    adapter: overrides.adapter ?? environment.adapter,
    processor,
    metrics,
    logger,
    clock: { now: () => 1000 },
    sleeper,
    dependencyProbe: overrides.probe ?? (async () => undefined),
    config: {
      consumerUrl: 'amqp://audit-consumer-dev@127.0.0.1:5672',
      exchange: 'audit.events',
      queue: 'audit.events.ingest',
      prefetch: 10,
      reconnectBackoff: { initialMs: 1, maxMs: 10 },
      probeBackoff: { initialMs: 1, maxMs: 10 },
    },
  });
  return { consumer, processor, metrics, logger, sleeper };
}

describe('IngestionConsumer', () => {
  it('starts with passive verification, prefetch and noAck=false', async () => {
    const environment = fakeEnvironment();
    const { consumer, metrics } = build(environment);
    await consumer.start();

    expect(environment.channel.checkExchange).toHaveBeenCalledWith('audit.events');
    expect(environment.channel.checkQueue).toHaveBeenCalledWith('audit.events.ingest');
    expect(environment.channel.prefetch).toHaveBeenCalledWith(10);
    expect(environment.channel.consume).toHaveBeenCalledWith(
      'audit.events.ingest',
      expect.any(Function),
      { noAck: false },
    );
    expect(metrics.recordPause).toHaveBeenCalledWith(false);
    expect(consumer.subscribed).toBe(true);
  });

  it('fails startup clearly on passive topology mismatch', async () => {
    const environment = fakeEnvironment();
    environment.channel.checkQueue.mockRejectedValueOnce('NOT_FOUND');
    const { consumer } = build(environment);
    await expect(consumer.start()).rejects.toThrow(
      /Broker topology verification failed for audit.events\/audit.events.ingest/,
    );
    expect(environment.channel.consume).not.toHaveBeenCalled();
  });

  it('stops reconnecting when a reconnect finds a topology mismatch', async () => {
    const first = fakeEnvironment('1');
    const second = fakeEnvironment('2');
    second.channel.checkExchange.mockRejectedValue(new Error('NOT_FOUND'));
    const adapter: AmqpAdapter = {
      connect: vi
        .fn()
        .mockResolvedValueOnce(first.adapter.connect('amqp://x'))
        .mockResolvedValueOnce(second.adapter.connect('amqp://x')),
    };
    const logger = fakeLogger();
    const { consumer } = build(first, { adapter, logger });
    await consumer.start();
    first.emitChannelClose();
    await consumer.drain();
    expect(consumer.subscribed).toBe(false);
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: expect.stringMatching(/topology verification failed/i) }),
    );
  });

  it('acknowledges an accepted delivery', async () => {
    const environment = fakeEnvironment();
    const { consumer, metrics } = build(environment);
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();

    expect(environment.channel.ack).toHaveBeenCalledOnce();
    expect(metrics.recordDeliveryCount).toHaveBeenCalledWith(1);
  });

  it.each<IngestOutcome>([
    { class: 'duplicate' },
    {
      class: 'rejected',
      reason: 'SCHEMA_VIOLATION',
      detail: [],
      disposition: 'stored',
    },
  ])('acknowledges the %s outcome', async (outcome) => {
    const environment = fakeEnvironment();
    const { consumer } = build(environment, { process: async () => outcome });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();
    expect(environment.channel.ack).toHaveBeenCalledOnce();
  });

  it('pauses, cancels, requeues and resubscribes on a dependency pause', async () => {
    const environment = fakeEnvironment();
    const probe = vi.fn(async () => undefined);
    const { consumer, metrics, logger } = build(environment, {
      process: async () => paused,
      probe,
    });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();

    expect(environment.channel.cancel).toHaveBeenCalledWith('tag-1');
    expect(environment.channel.nack).toHaveBeenCalledWith(expect.anything(), true);
    expect(environment.channel.ack).not.toHaveBeenCalled();
    expect(probe).toHaveBeenCalledOnce();
    expect(environment.channel.consume).toHaveBeenCalledTimes(2);
    expect(metrics.recordPause).toHaveBeenCalledWith(true);
    expect(metrics.recordPause).toHaveBeenCalledWith(false);
    expect(metrics.recordDependencyOutage).toHaveBeenCalledOnce();
    expect(logger.outage).toHaveBeenCalled();
  });

  it('does not probe or resubscribe on a hard rejection-budget pause', async () => {
    const environment = fakeEnvironment();
    const probe = vi.fn(async () => undefined);
    const { consumer, metrics, logger } = build(environment, {
      process: async () => hardPaused,
      probe,
    });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();

    expect(environment.channel.cancel).toHaveBeenCalledWith('tag-1');
    expect(environment.channel.nack).toHaveBeenCalledWith(expect.anything(), true);
    expect(environment.channel.ack).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
    expect(environment.channel.consume).toHaveBeenCalledTimes(1);
    expect(consumer.subscribed).toBe(false);
    expect(metrics.recordPause).toHaveBeenCalledWith(true);
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'hard-budget:rows', paused: true }),
    );
  });

  it('waits for the rate-limit refill before probing and resubscribing', async () => {
    const environment = fakeEnvironment();
    const probe = vi.fn(async () => undefined);
    const { consumer, sleeper } = build(environment, {
      process: async () => rateLimited,
      probe,
    });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();

    expect(sleeper.sleep).toHaveBeenCalledWith(250);
    expect(probe).toHaveBeenCalledOnce();
    expect(environment.channel.consume).toHaveBeenCalledTimes(2);
  });

  it('retries the probe after a transient probe failure', async () => {
    const environment = fakeEnvironment();
    const probe = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce('database down')
      .mockResolvedValueOnce(undefined);
    const logger = fakeLogger();
    const { consumer } = build(environment, {
      process: async () => paused,
      probe,
      logger,
    });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();

    expect(probe).toHaveBeenCalledTimes(2);
    expect(environment.channel.consume).toHaveBeenCalledTimes(2);
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'database down', paused: true }),
    );
  });

  it('uses the Error message when a probe fails with an Error', async () => {
    const environment = fakeEnvironment();
    const probe = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('probe error'))
      .mockResolvedValueOnce(undefined);
    const logger = fakeLogger();
    const { consumer } = build(environment, {
      process: async () => paused,
      probe,
      logger,
    });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'probe error' }),
    );
  });

  it('uses the Error message when the processor throws an Error', async () => {
    const environment = fakeEnvironment();
    const logger = fakeLogger();
    const { consumer } = build(environment, {
      process: async () => {
        throw new Error('processing error');
      },
      logger,
    });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'processing error' }),
    );
  });

  it('pauses when the processor throws unexpectedly', async () => {
    const environment = fakeEnvironment();
    const probe = vi.fn(async () => undefined);
    const { consumer, metrics } = build(environment, {
      process: async () => {
        throw 'processing exploded';
      },
      probe,
    });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.drain();

    expect(environment.channel.ack).not.toHaveBeenCalled();
    expect(environment.channel.nack).toHaveBeenCalledWith(expect.anything(), true);
    expect(metrics.recordPause).toHaveBeenCalledWith(true);
    expect(probe).toHaveBeenCalledOnce();
  });

  it('does not acknowledge a delivery that finishes after stop', async () => {
    const environment = fakeEnvironment();
    let resolveProcessing!: (outcome: IngestOutcome) => void;
    const processing = new Promise<IngestOutcome>((resolve) => {
      resolveProcessing = resolve;
    });
    const { consumer } = build(environment, { process: () => processing });
    await consumer.start();
    environment.deliver(delivery());
    await consumer.stop();
    resolveProcessing(accepted);
    await consumer.drain();

    expect(environment.channel.cancel).toHaveBeenCalledWith('tag-1');
    expect(environment.channel.nack).toHaveBeenCalledWith(expect.anything(), true);
    expect(environment.channel.close).toHaveBeenCalledOnce();
    expect(environment.connection.close).toHaveBeenCalledOnce();
    expect(environment.channel.ack).not.toHaveBeenCalled();
  });

  it('stops safely before starting', async () => {
    const environment = fakeEnvironment();
    const { consumer, metrics } = build(environment);
    await consumer.stop();
    expect(environment.channel.close).not.toHaveBeenCalled();
    expect(metrics.recordPause).toHaveBeenCalledWith(false);
    expect(consumer.subscribed).toBe(false);
  });

  it('ignores deliveries that arrive after stop', async () => {
    const environment = fakeEnvironment();
    const { consumer, processor } = build(environment);
    await consumer.start();
    await consumer.stop();
    environment.deliver(delivery());
    await consumer.drain();
    expect(processor.process).not.toHaveBeenCalled();
  });

  it('ignores a redelivery when no connection loss is active', async () => {
    const environment = fakeEnvironment();
    const { consumer, metrics } = build(environment);
    await consumer.start();
    environment.deliver(delivery({ redelivered: true }));
    await consumer.drain();
    expect(metrics.recordConnectionLossRedelivery).not.toHaveBeenCalled();
  });

  it('treats a connection error as connection loss and ignores close after stop', async () => {
    const first = fakeEnvironment('1');
    const second = fakeEnvironment('2');
    const adapter: AmqpAdapter = {
      connect: vi.fn().mockResolvedValueOnce(first.adapter.connect('amqp://x')).mockResolvedValueOnce(second.adapter.connect('amqp://x')),
    };
    const { consumer } = build(first, { adapter });
    await consumer.start();
    first.emitConnectionError();
    await consumer.drain();
    expect(second.channel.consume).toHaveBeenCalledOnce();

    await consumer.stop();
    second.emitConnectionClose();
    await consumer.drain();
    expect(adapter.connect).toHaveBeenCalledTimes(2);
  });

  it('ignores a second connection loss while a reconnect is already scheduled', async () => {
    const first = fakeEnvironment('1');
    const second = fakeEnvironment('2');
    const sleeps: (() => void)[] = [];
    const sleeper = {
      sleep: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            sleeps.push(resolve);
          }),
      ),
    };
    const adapter: AmqpAdapter = {
      connect: vi.fn().mockResolvedValueOnce(first.adapter.connect('amqp://x')).mockResolvedValueOnce(second.adapter.connect('amqp://x')),
    };
    const { consumer } = build(first, { adapter, sleeper });
    await consumer.start();
    first.emitChannelClose();
    first.emitChannelClose();
    while (sleeps.length > 0) {
      sleeps.shift()?.();
    }
    await consumer.drain();
    expect(adapter.connect).toHaveBeenCalledTimes(2);
    expect(second.channel.consume).toHaveBeenCalledOnce();
  });

  it('exits a pause loop when stopped during probing', async () => {
    const environment = fakeEnvironment();
    const reference: { consumer?: IngestionConsumer } = {};
    const probe = vi.fn(async () => {
      await reference.consumer?.stop();
      throw new Error('stopped');
    });
    const built = build(environment, { process: async () => paused, probe });
    reference.consumer = built.consumer;
    await built.consumer.start();
    environment.deliver(delivery());
    await built.consumer.drain();
    expect(probe).toHaveBeenCalledOnce();
    expect(environment.channel.close).toHaveBeenCalledOnce();
  });

  it('stops a reconnect loop when stopped during a failed reconnect', async () => {
    const first = fakeEnvironment('1');
    const adapter: AmqpAdapter = {
      connect: vi.fn().mockResolvedValueOnce(first.adapter.connect('amqp://x')).mockRejectedValue('down'),
    };
    const logger = fakeLogger();
    const built = build(first, { adapter, logger });
    const consumer = built.consumer;
    logger.outage = vi.fn(() => {
      void consumer.stop();
    });
    await consumer.start();
    first.emitConnectionClose();
    await consumer.drain();
    expect(adapter.connect).toHaveBeenCalledTimes(2);
    expect(logger.outage).toHaveBeenCalled();
  });

  it('reconnects after connection loss and records a redelivery', async () => {
    const first = fakeEnvironment('1');
    const second = fakeEnvironment('2');
    const adapter: AmqpAdapter = {
      connect: vi.fn().mockResolvedValueOnce(first.adapter.connect('amqp://x')).mockResolvedValueOnce(second.adapter.connect('amqp://x')),
    };
    const { consumer, metrics } = build(first, { adapter });
    await consumer.start();
    first.emitConnectionClose();
    await consumer.drain();

    expect(second.channel.consume).toHaveBeenCalledOnce();
    first.emitConnectionClose();
    await consumer.drain();
    expect(adapter.connect).toHaveBeenCalledTimes(2);

    second.deliver(delivery({ deliveryTag: 2, redelivered: true }));
    await consumer.drain();
    expect(second.channel.ack).toHaveBeenCalledOnce();
    expect(metrics.recordConnectionLossRedelivery).toHaveBeenCalledOnce();
  });

  it('retries the initial connection with backoff', async () => {
    const environment = fakeEnvironment();
    const logger = fakeLogger();
    const sleeper = { sleep: vi.fn(async () => undefined) };
    const adapter: AmqpAdapter = {
      connect: vi.fn().mockRejectedValueOnce('broker down').mockResolvedValueOnce(environment.adapter.connect('amqp://x')),
    };
    const { consumer } = build(environment, { adapter, logger, sleeper });
    await consumer.start();

    expect(adapter.connect).toHaveBeenCalledTimes(2);
    expect(sleeper.sleep).toHaveBeenCalled();
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'broker down' }),
    );
    expect(environment.channel.consume).toHaveBeenCalledOnce();
  });

  it('uses the Error message when the initial connection retry fails', async () => {
    const environment = fakeEnvironment();
    const logger = fakeLogger();
    const adapter: AmqpAdapter = {
      connect: vi
        .fn()
        .mockRejectedValueOnce(new Error('broker error'))
        .mockResolvedValueOnce(environment.adapter.connect('amqp://x')),
    };
    const { consumer } = build(environment, { adapter, logger });
    await consumer.start();
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'broker error' }),
    );
  });

  it('retries reconnect after a failed reconnection attempt', async () => {
    const environment = fakeEnvironment();
    const second = fakeEnvironment('2');
    const adapter: AmqpAdapter = {
      connect: vi
        .fn()
        .mockResolvedValueOnce(environment.adapter.connect('amqp://x'))
        .mockRejectedValueOnce('still down')
        .mockResolvedValueOnce(second.adapter.connect('amqp://x')),
    };
    const logger = fakeLogger();
    const { consumer } = build(environment, { adapter, logger });
    await consumer.start();
    environment.emitChannelClose();
    await consumer.drain();

    expect(adapter.connect).toHaveBeenCalledTimes(3);
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'still down' }),
    );
    expect(second.channel.consume).toHaveBeenCalledOnce();
  });

  it('uses the Error message when a reconnection attempt fails', async () => {
    const environment = fakeEnvironment();
    const second = fakeEnvironment('2');
    const adapter: AmqpAdapter = {
      connect: vi
        .fn()
        .mockResolvedValueOnce(environment.adapter.connect('amqp://x'))
        .mockRejectedValueOnce(new Error('reconnect error'))
        .mockResolvedValueOnce(second.adapter.connect('amqp://x')),
    };
    const logger = fakeLogger();
    const { consumer } = build(environment, { adapter, logger });
    await consumer.start();
    environment.emitChannelClose();
    await consumer.drain();
    expect(logger.outage).toHaveBeenCalledWith(
      expect.objectContaining({ cause: 'reconnect error' }),
    );
  });

  it('treats channel error and cancel events as connection loss', async () => {
    const environment = fakeEnvironment();
    const second = fakeEnvironment('2');
    const adapter: AmqpAdapter = {
      connect: vi.fn().mockResolvedValueOnce(environment.adapter.connect('amqp://x')).mockResolvedValueOnce(second.adapter.connect('amqp://x')),
    };
    const { consumer } = build(environment, { adapter });
    await consumer.start();
    environment.emitChannelError();
    await consumer.drain();
    expect(second.channel.consume).toHaveBeenCalledOnce();

    const third = fakeEnvironment('3');
    const fourth = fakeEnvironment('4');
    let calls = 0;
    const cancelAdapter: AmqpAdapter = {
      connect: vi.fn(async () => {
        calls += 1;
        return calls === 1 ? fourth.adapter.connect('amqp://x') : third.adapter.connect('amqp://x');
      }),
    };
    const cancelConsumer = build(fourth, { adapter: cancelAdapter }).consumer;
    await cancelConsumer.start();
    fourth.emitChannelCancel();
    await cancelConsumer.drain();
    expect(third.channel.consume).toHaveBeenCalledOnce();
  });
});
