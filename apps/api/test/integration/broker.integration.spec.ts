import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { GetMessage } from 'amqplib';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAmqplibProducerAdapter } from '../../src/producer/amqplib-producer-adapter.js';
import { createAmqplibConsumerAdapter } from '../../src/amqp/amqplib-consumer-adapter.js';
import { IngestionConsumer } from '../../src/ingestion/consumer.js';
import { EventPublisher } from '../../src/producer/publisher.js';
import { SystemSleeper } from '../../src/common/clock.js';
import { sha256Digest } from '../../src/canonicalization/canonicalize.js';
import { loadProducerRegistry } from '../../src/ingestion/producer-registry.js';
import { MessageProcessor } from '../../src/ingestion/message-processor.js';
import { prepareAcceptedEvent } from '../../src/ingestion/accepted-event.js';
import { PrometheusIngestMetrics } from '../../src/metrics/ingest-metrics.js';
import { insertAcceptedEvent } from '../../src/persistence/event-repository.js';
import type { Queryable } from '../../src/persistence/queryable.js';
import { loadRejectionBudgetCounts } from '../../src/rejection/budget-seed.js';
import { RejectionBudgetService } from '../../src/rejection/budget-service.js';
import { persistRejection } from '../../src/rejection/rejection-store.js';
import { classifyDelivery } from '../../src/validation/delivery-classifier.js';
import { loadEventSchema } from '../../src/validation/event-schema.js';
import { verifyBrokerTopology } from '../../src/broker/bootstrap.js';
import { HttpManagementClient } from '../../src/broker/management-client.js';
import {
  adminAmqpUrl,
  adminManagement,
  bindQueue,
  bootstrapManagement,
  brokerConfig,
  connectAs,
  connectConfirm,
  createTestExchange,
  createTestQueue,
  deleteQueue,
  expectChannelError,
  integrationEnabled,
  producerUrl,
  uniqueName,
  waitFor,
} from './broker-helpers.js';
import { appPool, queryable, uuid } from './helpers.js';


describe.skipIf(!integrationEnabled)('real RabbitMQ accounts, topology and producer outcomes', () => {
  let app: Pool;
  let db: Queryable;
  let processor: MessageProcessor;

  beforeAll(async () => {
    app = appPool();
    db = queryable(app);
    const registry = loadProducerRegistry('config/producer-registry.example.json', 'development');
    const validator = loadEventSchema();
    const budget = new RejectionBudgetService(
      {
        maxRows: 1_000_000,
        maxBytes: 1_000_000_000,
        writeRatePerSecond: 1000,
        alertRatio: 0.8,
        reseedIntervalSeconds: 60,
      },
      { now: () => Date.now() },
    );
    budget.seed(await loadRejectionBudgetCounts(db));
    processor = new MessageProcessor({
      classify: (input) =>
        classifyDelivery(input, {
          registry,
          validator,
          maxPayloadBytes: 65536,
          maxJsonDepth: 32,
        }),
      prepare: prepareAcceptedEvent,
      insertEvent: (record) => insertAcceptedEvent(db, record),
      persistRejection: (source) => persistRejection(db, budget, source),
      metrics: new PrometheusIngestMetrics(),
      logger: { securityAlert: () => undefined, rejection: () => undefined, outage: () => undefined,
      internalFailure: () => undefined,
      query: () => undefined },
      clock: { now: () => Date.now() },
      sleeper: { sleep: async () => undefined },
      transientMaxAttempts: 3,
      transientBackoffMs: [10, 20, 50],
    });
  });

  afterAll(async () => {
    await app.end();
  });

  async function getMessage(queue: string): Promise<GetMessage> {
    const { model, channel } = await connectAs(adminAmqpUrl());
    try {
      return await waitFor(async () => {
        const message = await channel.get(queue, { noAck: true });
        return message === false ? undefined : message;
      });
    } finally {
      await model.close();
    }
  }

  it('provisions least-privilege accounts, no impersonator, and the expected topology', async () => {
    const admin = adminManagement();
    const users = await admin.get<{ name: string; tags: string[] }[]>('/api/users');
    const bootstrap = users?.find((user) => user.name === 'audit-bootstrap');
    const producer = users?.find((user) => user.name === 'audit-producer-dev');
    const consumer = users?.find((user) => user.name === 'audit-consumer-dev');
    expect(bootstrap?.tags).toEqual(['administrator']);
    expect(producer?.tags).toEqual([]);
    expect(consumer?.tags).toEqual([]);

    const permissions = await admin.get<{ user: string; configure: string; write: string; read: string }[]>(
      '/api/permissions',
    );
    expect(permissions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          user: 'audit-producer-dev',
          configure: '',
          write: '^audit\\.events$',
          read: '',
        }),
        expect.objectContaining({
          user: 'audit-consumer-dev',
          configure: '',
          write: '',
          read: '^audit\\.events$|^audit\\.events\\.ingest$',
        }),
      ]),
    );

    const operator = brokerConfig();
    expect(operator.config.consumerAccount.username).toBe('audit-consumer-dev');
    expect(operator.config.producerAccount.username).toBe('audit-producer-dev');

    await expect(verifyBrokerTopology(admin, operator.config)).resolves.toBeUndefined();
    const wrong = { ...operator.config, deliveryLimit: 999 };
    await expect(verifyBrokerTopology(admin, wrong)).rejects.toThrow(
      /argument x-delivery-limit/,
    );
  });

  it('verifies bindings and repairs only dedicated test resources', async () => {
    const operator = brokerConfig();
    const admin = adminManagement();
    const queue = uniqueName('audit.test.binding');
    const routingKey = uniqueName('audit.test.binding');
    const durableArgs = {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
      'x-delivery-limit': 20,
      'x-dead-letter-exchange': 'audit.events.dlx',
      'x-dead-letter-routing-key': 'audit.event.v1.dlq',
      'x-dead-letter-strategy': 'at-least-once',
      'x-overflow': 'reject-publish',
      'x-max-length': 100000,
      'x-max-length-bytes': 104857600,
    };
    const config = { ...operator.config, queue, routingKey };
    const bootstrap = bootstrapManagement();
    try {
      await createTestQueue(bootstrap, queue, durableArgs);
      await expect(verifyBrokerTopology(admin, config)).rejects.toThrow(
        /binding audit.events -> .* does not exist/,
      );
      await bindQueue(bootstrap, 'audit.events', queue, routingKey);
      await expect(verifyBrokerTopology(admin, config)).resolves.toBeUndefined();

      await deleteQueue(bootstrap, queue);
      await createTestQueue(bootstrap, queue, { ...durableArgs, 'x-max-length': 1 });
      await bindQueue(bootstrap, 'audit.events', queue, routingKey);
      await expect(verifyBrokerTopology(admin, config)).rejects.toThrow(
        /argument x-max-length is 1, expected 100000/,
      );

      await deleteQueue(bootstrap, queue);
      await createTestQueue(bootstrap, queue, durableArgs);
      await bindQueue(bootstrap, 'audit.events', queue, routingKey);
      await expect(verifyBrokerTopology(admin, config)).resolves.toBeUndefined();
    } finally {
      await deleteQueue(bootstrap, queue).catch(() => undefined);
    }

    const consumerUrl = new URL(String(process.env['AMQP_CONSUMER_URL']));
    const consumerManagement = new HttpManagementClient(
      operator.managementUrl,
      decodeURIComponent(consumerUrl.username),
      decodeURIComponent(consumerUrl.password),
    );
    await expect(consumerManagement.get('/api/overview')).rejects.toThrow(/HTTP 401/);
  });

  it('fails startup clearly when the pre-provisioned queue is missing', async () => {
    const consumer = new IngestionConsumer({
      adapter: createAmqplibConsumerAdapter(),
      processor,
      metrics: new PrometheusIngestMetrics(),
      logger: { securityAlert: () => undefined, rejection: () => undefined, outage: () => undefined,
      internalFailure: () => undefined,
      query: () => undefined },
      clock: { now: () => Date.now() },
      sleeper: { sleep: async () => undefined },
      dependencyProbe: async () => undefined,
      config: {
        consumerUrl: String(process.env['AMQP_CONSUMER_URL']),
        exchange: 'audit.events',
        queue: uniqueName('audit.test.missing.queue'),
        prefetch: 1,
        reconnectBackoff: { initialMs: 1, maxMs: 1 },
        probeBackoff: { initialMs: 1, maxMs: 1 },
      },
    });
    await expect(consumer.start()).rejects.toThrow(/Broker topology verification failed/);
  });

  it('enforces producer and consumer permission boundaries', async () => {
    const producer = await connectAs(producerUrl());
    try {
      await producer.channel.checkExchange('audit.events');
      const producerError = expectChannelError(producer.channel);
      producer.channel.assertExchange('audit.events', 'topic', { durable: true }).catch(() => undefined);
      await expect(producerError).resolves.toBeInstanceOf(Error);
    } finally {
      await producer.model.close().catch(() => undefined);
    }

    const producerConsume = await connectAs(producerUrl());
    try {
      const consumeError = expectChannelError(producerConsume.channel);
      await producerConsume.channel
        .consume('audit.events.ingest', () => undefined, { noAck: false })
        .catch(() => undefined);
      await expect(consumeError).resolves.toBeInstanceOf(Error);
    } finally {
      await producerConsume.model.close().catch(() => undefined);
    }

    const consumer = await connectAs(String(process.env['AMQP_CONSUMER_URL']));
    try {
      await consumer.channel.checkExchange('audit.events');
      await consumer.channel.checkQueue('audit.events.ingest');
      const publishError = expectChannelError(consumer.channel);
      consumer.channel.publish('audit.events', 'audit.event.v1', Buffer.from('{}'));
      await expect(publishError).resolves.toBeInstanceOf(Error);
    } finally {
      await consumer.model.close().catch(() => undefined);
    }

    const consumerDeclare = await connectAs(String(process.env['AMQP_CONSUMER_URL']));
    try {
      const declareError = expectChannelError(consumerDeclare.channel);
      consumerDeclare.channel.assertQueue('audit.events.ingest', { durable: true }).catch(() => undefined);
      await expect(declareError).resolves.toBeInstanceOf(Error);
    } finally {
      await consumerDeclare.model.close().catch(() => undefined);
    }
  });

  it('refuses a forged or mismatching user_id at the broker', async () => {
    const { model, channel } = await connectConfirm(producerUrl());
    try {
      const errorPromise = new Promise<Error>((resolve) => {
        channel.once('error', resolve);
        channel.once('close', () => resolve(new Error('channel closed')));
      });
      channel.publish('audit.events', 'audit.event.v1', Buffer.from('{}'), {
        userId: 'audit',
        mandatory: true,
      });
      await expect(errorPromise).resolves.toBeInstanceOf(Error);
    } finally {
      await model.close().catch(() => undefined);
    }
  });

  it('delivers missing and unknown broker identities to ingestion classification', async () => {
    const admin = adminManagement();
    const unknownUser = uniqueName('audit-producer-unknown-dev');
    const unknownPassword = randomUUID();
    await admin.put(`/api/users/${encodeURIComponent(unknownUser)}`, {
      password: unknownPassword,
      tags: '',
    });
    await admin.put(`/api/permissions/%2F/${encodeURIComponent(unknownUser)}`, {
      configure: '',
      write: '^audit\\.events$',
      read: '',
    });

    const missingQueue = uniqueName('audit.test.missing');
    const unknownQueue = uniqueName('audit.test.unknown');
    const routingKey = uniqueName('audit.test.identity');
    const bootstrap = bootstrapManagement();
    const queueArgs = {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
    };
    await createTestQueue(bootstrap, missingQueue, queueArgs);
    await createTestQueue(bootstrap, unknownQueue, queueArgs);
    await bindQueue(bootstrap, 'audit.events', missingQueue, `${routingKey}.missing`);
    await bindQueue(bootstrap, 'audit.events', unknownQueue, `${routingKey}.unknown`);

    const missing = await connectConfirm(producerUrl());
    try {
      await missing.channel.publish('audit.events', `${routingKey}.missing`, Buffer.from('{}'), {
        persistent: true,
      });
      await missing.channel.waitForConfirms();
    } finally {
      await missing.model.close().catch(() => undefined);
    }

    const producer = new URL(producerUrl());
    const unknownPort = producer.port === '' ? '5672' : producer.port;
    const unknownUrl = `amqp://${encodeURIComponent(unknownUser)}:${encodeURIComponent(
      unknownPassword,
    )}@${producer.hostname}:${unknownPort}`;
    const unknown = await connectConfirm(unknownUrl);
    try {
      await unknown.channel.publish('audit.events', `${routingKey}.unknown`, Buffer.from('{}'), {
        persistent: true,
        userId: unknownUser,
      });
      await unknown.channel.waitForConfirms();
    } finally {
      await unknown.model.close().catch(() => undefined);
    }

    const missingMessage = await getMessage(missingQueue);
    expect(missingMessage.properties.userId).toBeUndefined();
    const missingOutcome = await processor.process({
      brokerUserId: missingMessage.properties.userId as string | undefined,
      messageId: missingMessage.properties.messageId as string | undefined,
      body: missingMessage.content,
    });
    expect(missingOutcome).toMatchObject({ class: 'rejected', reason: 'MISSING_PRODUCER_IDENTITY' });

    const unknownMessage = await getMessage(unknownQueue);
    expect(unknownMessage.properties.userId).toBe(unknownUser);
    const unknownOutcome = await processor.process({
      brokerUserId: unknownMessage.properties.userId as string,
      messageId: unknownMessage.properties.messageId as string | undefined,
      body: unknownMessage.content,
    });
    expect(unknownOutcome).toMatchObject({ class: 'rejected', reason: 'UNKNOWN_PRODUCER' });
  });

  it('treats mandatory unroutable publishes as failures', async () => {
    const adapter = createAmqplibProducerAdapter();
    const connection = await adapter.connect(producerUrl());
    try {
      const publisher = new EventPublisher(connection.channel, new SystemSleeper(), {
        confirmTimeoutMs: 2000,
        returnGraceMs: 20,
        maxAttempts: 1,
        backoff: { initialMs: 1, maxMs: 1 },
      });
      await expect(
        publisher.publish({
          exchange: 'audit.events',
          routingKey: uniqueName('unbound'),
          eventId: uuid(),
          body: Buffer.from('{}'),
          userId: 'audit-producer-dev',
        }),
      ).rejects.toMatchObject({ reason: 'returned' });
    } finally {
      await connection.close();
    }
  });

  it('receives a negative confirm when a bounded queue overflows', async () => {
    const queue = uniqueName('audit.test.overflow');
    const routingKey = uniqueName('audit.test.overflow');
    const bootstrap = bootstrapManagement();
    await createTestQueue(bootstrap, queue, {
      'x-max-length': 1,
      'x-overflow': 'reject-publish',
    });
    await bindQueue(bootstrap, 'audit.events', queue, routingKey);

    const adapter = createAmqplibProducerAdapter();
    const connection = await adapter.connect(producerUrl());
    try {
      const publisher = new EventPublisher(connection.channel, new SystemSleeper(), {
        confirmTimeoutMs: 2000,
        returnGraceMs: 20,
        maxAttempts: 1,
        backoff: { initialMs: 1, maxMs: 1 },
      });
      await publisher.publish({
        exchange: 'audit.events',
        routingKey,
        eventId: uuid(),
        body: Buffer.from('first'),
        userId: 'audit-producer-dev',
      });
      await expect(
        publisher.publish({
          exchange: 'audit.events',
          routingKey,
          eventId: uuid(),
          body: Buffer.from('second'),
          userId: 'audit-producer-dev',
        }),
      ).rejects.toMatchObject({ reason: 'negative-confirm' });
    } finally {
      await connection.close();
    }
  });

  it('dead-letters only after the quorum delivery limit', async () => {
    const dlx = uniqueName('audit.test.dlx');
    const dlq = uniqueName('audit.test.dlq');
    const queue = uniqueName('audit.test.limit');
    const routingKey = uniqueName('audit.test.limit');
    const bootstrap = bootstrapManagement();
    await createTestExchange(bootstrap, dlx, 'fanout');
    await createTestQueue(bootstrap, dlq, {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
    });
    await bindQueue(bootstrap, dlx, dlq, 'dead');
    await createTestQueue(bootstrap, queue, {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
      'x-delivery-limit': 2,
      'x-dead-letter-exchange': dlx,
      'x-dead-letter-routing-key': 'dead',
      'x-dead-letter-strategy': 'at-least-once',
      'x-overflow': 'reject-publish',
    });
    await bindQueue(bootstrap, 'audit.events', queue, routingKey);

    const { model: producerModel, channel: producerChannel } = await connectConfirm(producerUrl());
    try {
      await producerChannel.publish('audit.events', routingKey, Buffer.from('poison'), {
        persistent: true,
        userId: 'audit-producer-dev',
      });
      await producerChannel.waitForConfirms();
    } finally {
      await producerModel.close().catch(() => undefined);
    }

    const { model, channel } = await connectAs(adminAmqpUrl());
    try {
      let deliveries = 0;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const message = await channel.get(queue, { noAck: false });
        if (message === false) {
          break;
        }
        deliveries += 1;
        channel.nack(message, false, false);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(deliveries).toBeGreaterThan(0);
      const deadLettered = await waitFor(async () => {
        const message = await channel.get(dlq, { noAck: true });
        return message === false ? undefined : message;
      });
      expect(deadLettered.content.toString()).toBe('poison');
    } finally {
      await model.close().catch(() => undefined);
    }
  }, 20_000);

  it('enforces the broker 1 MiB maximum and the application 65,536-byte limit', async () => {
    const diagnostics = execFileSync(
      'docker',
      [
        'exec',
        process.env['INTEGRATION_RABBITMQ_CONTAINER'] ?? 'audit-rabbitmq',
        'rabbitmq-diagnostics',
        '-q',
        'environment',
      ],
      { encoding: 'utf8' },
    );
    expect(diagnostics).toContain('{max_message_size,1048576}');

    const queue = uniqueName('audit.test.size');
    const routingKey = uniqueName('audit.test.size');
    const bootstrap = bootstrapManagement();
    await createTestQueue(bootstrap, queue, {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
    });
    await bindQueue(bootstrap, 'audit.events', queue, routingKey);

    const oversizedApplicationBody = Buffer.alloc(65_537, 0x20);
    const publisherConnection = await connectConfirm(producerUrl());
    try {
      await publisherConnection.channel.publish(
        'audit.events',
        routingKey,
        oversizedApplicationBody,
        { persistent: true, userId: 'audit-producer-dev' },
      );
      await publisherConnection.channel.waitForConfirms();
    } finally {
      await publisherConnection.model.close().catch(() => undefined);
    }
    const delivered = await getMessage(queue);
    expect(delivered.content.byteLength).toBe(65_537);
    const outcome = await processor.process({
      brokerUserId: 'audit-producer-dev',
      messageId: delivered.properties.messageId as string | undefined,
      body: delivered.content,
    });
    expect(outcome).toMatchObject({ class: 'rejected', reason: 'PAYLOAD_TOO_LARGE' });

    const oversizedBrokerBody = Buffer.alloc(1_048_577, 0x20);
    const digest = sha256Digest(oversizedBrokerBody);
    const { model, channel } = await connectConfirm(producerUrl());
    try {
      const errorPromise = new Promise<Error>((resolve) => {
        channel.once('error', resolve);
        channel.once('close', () => resolve(new Error('channel closed')));
      });
      channel.publish('audit.events', routingKey, oversizedBrokerBody, {
        persistent: true,
        userId: 'audit-producer-dev',
      });
      await expect(errorPromise).resolves.toBeInstanceOf(Error);
    } finally {
      await model.close().catch(() => undefined);
    }
    const rows = await app.query(
      'SELECT 1 FROM ingestion_rejections WHERE "bodySha256" = $1',
      [digest],
    );
    expect(rows.rowCount).toBe(0);
  });
});
