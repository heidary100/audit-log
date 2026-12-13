import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAmqplibConsumerAdapter } from '../../src/amqp/amqplib-consumer-adapter.js';
import { sha256Digest } from '../../src/canonicalization/canonicalize.js';
import { SystemClock, SystemSleeper } from '../../src/common/clock.js';
import { prepareAcceptedEvent } from '../../src/ingestion/accepted-event.js';
import { IngestionConsumer } from '../../src/ingestion/consumer.js';
import { MessageProcessor } from '../../src/ingestion/message-processor.js';
import { loadProducerRegistry } from '../../src/ingestion/producer-registry.js';
import { PrometheusIngestMetrics } from '../../src/metrics/ingest-metrics.js';
import { ingestPaused } from '../../src/metrics/metrics.registry.js';
import { insertAcceptedEvent } from '../../src/persistence/event-repository.js';
import type { Queryable } from '../../src/persistence/queryable.js';
import { loadRejectionBudgetCounts } from '../../src/rejection/budget-seed.js';
import { RejectionBudgetService } from '../../src/rejection/budget-service.js';
import { persistRejection } from '../../src/rejection/rejection-store.js';
import { classifyDelivery } from '../../src/validation/delivery-classifier.js';
import { loadEventSchema } from '../../src/validation/event-schema.js';
import {
  adminManagement,
  bindQueue,
  bootstrapManagement,
  connectAs,
  connectConfirm,
  createTestQueue,
  integrationEnabled,
  producerUrl,
  uniqueName,
  waitFor,
} from './broker-helpers.js';
import { adminAmqpUrl } from './broker-helpers.js';
import { appPool, queryable, uuid } from './helpers.js';
import { assertProjectContainer } from './isolation.js';

const POSTGRES_CONTAINER = process.env['INTEGRATION_POSTGRES_CONTAINER'] ?? 'audit-postgres';
const BROKER_CONTAINER = process.env['INTEGRATION_RABBITMQ_CONTAINER'] ?? 'audit-rabbitmq';
const POSTGRES_CONTAINER_USER = process.env['INTEGRATION_POSTGRES_USER'] ?? 'audit';
const POSTGRES_CONTAINER_DB = process.env['INTEGRATION_POSTGRES_DB'] ?? 'audit_logs';


function stopContainer(name: string): void {
  assertProjectContainer(name);
  execFileSync('docker', ['stop', name]);
}

function startContainer(name: string): void {
  assertProjectContainer(name);
  execFileSync('docker', ['start', name]);
}

async function waitForPostgres(): Promise<void> {
  await waitFor(async () => {
    try {
      execFileSync(
        'docker',
        [
          'exec',
          POSTGRES_CONTAINER,
          'pg_isready',
          '-U',
          POSTGRES_CONTAINER_USER,
          '-d',
          POSTGRES_CONTAINER_DB,
        ],
        { stdio: 'ignore' },
      );
      return true;
    } catch {
      return undefined;
    }
  }, 60_000);
}

async function waitForBroker(): Promise<void> {
  await waitFor(async () => {
    try {
      execFileSync(
        'docker',
        ['exec', BROKER_CONTAINER, 'rabbitmq-diagnostics', '-q', 'ping'],
        { stdio: 'ignore' },
      );
      return true;
    } catch {
      return undefined;
    }
  }, 60_000);
  await waitFor(async () => {
    try {
      const { model } = await connectConfirm(producerUrl());
      await model.close();
      return true;
    } catch {
      return undefined;
    }
  }, 60_000);
}

function event(): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    eventId: uuid(),
    occurredAt: '2026-12-05T09:41:00.000Z',
    source: { product: 'admin-console', environment: 'development' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    actor: { type: 'USER', id: 'user-1', identifier: 'j.doe' },
    entity: { type: 'user', id: 'entity-1' },
    change: { before: {}, after: {} },
    error: null,
    batch: null,
    metadata: {},
  };
}

function bodyOf(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), 'utf8');
}

describe.skipIf(!integrationEnabled)('serial outage and operator recovery', () => {
  let app: Pool;
  let db: Queryable;
  let consumer: IngestionConsumer;
  let metrics: PrometheusIngestMetrics;

  beforeAll(async () => {
    app = appPool();
    app.on('error', () => undefined);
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
      new SystemClock(),
    );
    budget.seed(await loadRejectionBudgetCounts(db));
    metrics = new PrometheusIngestMetrics();
    const logger = {
      securityAlert: () => undefined,
      rejection: () => undefined,
      outage: () => undefined,
      internalFailure: () => undefined,
      query: () => undefined,
    };
    const processor = new MessageProcessor({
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
      metrics,
      logger,
      clock: new SystemClock(),
      sleeper: new SystemSleeper(),
      transientMaxAttempts: 3,
      transientBackoffMs: [10, 20, 50],
    });
    consumer = new IngestionConsumer({
      adapter: createAmqplibConsumerAdapter(),
      processor,
      metrics,
      logger,
      clock: new SystemClock(),
      sleeper: new SystemSleeper(),
      dependencyProbe: async () => {
        await db.query('SELECT 1');
      },
      config: {
        consumerUrl: String(process.env['AMQP_CONSUMER_URL']),
        exchange: 'audit.events',
        queue: 'audit.events.ingest',
        prefetch: 10,
        reconnectBackoff: { initialMs: 50, maxMs: 500 },
        probeBackoff: { initialMs: 50, maxMs: 500 },
      },
    });
    await consumer.start();
  }, 30_000);

  afterAll(async () => {
    await consumer.stop();
    await app.end();
  });

  async function publish(body: Buffer): Promise<void> {
    const { model, channel } = await connectConfirm(producerUrl());
    try {
      await channel.publish('audit.events', 'audit.event.v1', body, {
        persistent: true,
        messageId: randomUUID(),
        userId: 'audit-producer-dev',
      });
      await channel.waitForConfirms();
    } finally {
      await model.close().catch(() => undefined);
    }
  }

  async function queueDepth(): Promise<number> {
    const queue = await adminManagement().get<{ messages: number }>(
      '/api/queues/%2F/audit.events.ingest',
    );
    return queue?.messages ?? 0;
  }

  it('pauses on PostgreSQL loss, retains the backlog and resumes after restart', async () => {
    const valid = event();
    const invalid = bodyOf({ malformed: true, nonce: uuid() });
    let stopped = false;
    try {
      stopContainer(POSTGRES_CONTAINER);
      stopped = true;
      await publish(bodyOf(valid));
      await publish(invalid);
      await waitFor(async () => {
        const paused = await ingestPaused.get();
        return paused.values[0]?.value === 1 ? true : undefined;
      }, 15_000);
      await waitFor(async () => ((await queueDepth()) > 0 ? true : undefined), 15_000);
    } finally {
      if (stopped) {
        startContainer(POSTGRES_CONTAINER);
        await waitForPostgres();
      }
    }

    await waitFor(async () => {
      const result = await app.query(
        'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
        [valid['eventId']],
      );
      return result.rowCount === 1 ? true : undefined;
    }, 30_000);
    await waitFor(async () => {
      const result = await app.query(
        'SELECT 1 FROM ingestion_rejections WHERE "bodySha256" = $1',
        [sha256Digest(invalid)],
      );
      return result.rowCount === 1 ? true : undefined;
    }, 30_000);
    await waitFor(async () => ((await queueDepth()) === 0 ? true : undefined), 15_000);
    const paused = await ingestPaused.get();
    expect(paused.values[0]?.value).toBe(0);
  }, 90_000);

  it('retains a persistent message across a project broker restart', async () => {
    const queue = uniqueName('audit.test.restart');
    const routingKey = uniqueName('audit.test.restart');
    const bootstrap = bootstrapManagement();
    await createTestQueue(bootstrap, queue, {
      'x-queue-type': 'quorum',
      'x-quorum-initial-group-size': 1,
    });
    await bindQueue(bootstrap, 'audit.events', queue, routingKey);

    const { model, channel } = await connectConfirm(producerUrl());
    try {
      await channel.publish('audit.events', routingKey, Buffer.from('survives'), {
        persistent: true,
        userId: 'audit-producer-dev',
      });
      await channel.waitForConfirms();
    } finally {
      await model.close().catch(() => undefined);
    }

    let stopped = false;
    try {
      stopContainer(BROKER_CONTAINER);
      stopped = true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      if (stopped) {
        startContainer(BROKER_CONTAINER);
        await waitForBroker();
      }
    }

    const admin = await connectAs(adminAmqpUrl());
    try {
      const message = await waitFor(async () => {
        const result = await admin.channel.get(queue, { noAck: true });
        return result === false ? undefined : result;
      }, 30_000);
      expect(message.content.toString()).toBe('survives');
    } finally {
      await admin.model.close().catch(() => undefined);
    }

    // The consumer reconnects independently of the producer probe above.
    // Wait for it before the next restart test stops the broker again.
    await waitFor(async () => (consumer.subscribed ? true : undefined), 60_000);
  }, 90_000);

  it('reconnects and resubscribes after a project broker restart', async () => {
    let stopped = false;
    try {
      stopContainer(BROKER_CONTAINER);
      stopped = true;
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      if (stopped) {
        startContainer(BROKER_CONTAINER);
        await waitForBroker();
      }
    }

    await waitFor(async () => (consumer.subscribed ? true : undefined), 60_000);
    const valid = event();
    await publish(bodyOf(valid));
    await waitFor(async () => {
      const result = await app.query(
        'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
        [valid['eventId']],
      );
      return result.rowCount === 1 ? true : undefined;
    }, 30_000);
  }, 120_000);
});
