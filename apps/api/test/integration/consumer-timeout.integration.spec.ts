import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type {
  AmqpAdapter,
  ConsumerChannel,
  ConsumerConnection,
  ConsumerDelivery,
} from '../../src/amqp/types.js';
import { SystemClock, SystemSleeper } from '../../src/common/clock.js';
import { IngestionConsumer } from '../../src/ingestion/consumer.js';
import { MessageProcessor } from '../../src/ingestion/message-processor.js';
import { prepareAcceptedEvent } from '../../src/ingestion/accepted-event.js';
import { loadProducerRegistry } from '../../src/ingestion/producer-registry.js';
import { PrometheusIngestMetrics } from '../../src/metrics/ingest-metrics.js';
import type { SafeLogger } from '../../src/observability/safe-logger.js';
import {
  insertAcceptedEvent,
  type EventInsertOutcome,
} from '../../src/persistence/event-repository.js';
import { loadRejectionBudgetCounts } from '../../src/rejection/budget-seed.js';
import { RejectionBudgetService } from '../../src/rejection/budget-service.js';
import { persistRejection } from '../../src/rejection/rejection-store.js';
import { readDatabaseError } from '../../src/persistence/database-errors.js';
import { classifyDelivery } from '../../src/validation/delivery-classifier.js';
import { loadEventSchema } from '../../src/validation/event-schema.js';
import { appPool, integrationEnabled, queryable, uuid } from './helpers.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function fakeAdapter(): {
  adapter: AmqpAdapter;
  channel: {
    ack: ReturnType<typeof vi.fn>;
    nack: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    deliver(delivery: ConsumerDelivery): void;
  };
} {
  let handler: ((delivery: ConsumerDelivery) => void) | undefined;
  const channel = {
    checkExchange: vi.fn(async () => undefined),
    checkQueue: vi.fn(async () => undefined),
    prefetch: vi.fn(async () => undefined),
    consume: vi.fn(async (_queue: string, callback: (delivery: ConsumerDelivery) => void) => {
      handler = callback;
      return 'tag-1';
    }),
    cancel: vi.fn(async () => undefined),
    ack: vi.fn(),
    nack: vi.fn(),
    reject: vi.fn(),
    close: vi.fn(async () => undefined),
    onClose: vi.fn(),
    onError: vi.fn(),
    onCancel: vi.fn(),
  };
  const connection = {
    createChannel: vi.fn(async () => channel as unknown as ConsumerChannel),
    close: vi.fn(async () => undefined),
    onClose: vi.fn(),
    onError: vi.fn(),
  };
  return {
    adapter: {
      connect: vi.fn(async () => connection as unknown as ConsumerConnection),
    },
    channel: {
      ack: channel.ack,
      nack: channel.nack,
      cancel: channel.cancel,
      deliver(delivery: ConsumerDelivery) {
        handler?.(delivery);
      },
    },
  };
}

describe.skipIf(!integrationEnabled)('consumer transaction timeout handling', () => {
  let app: Pool;

  beforeAll(() => {
    app = appPool();
    app.on('error', () => undefined);
  });

  afterAll(async () => {
    await app.end();
  });

  it('does not ack or commit a partial row when the ingestion transaction exceeds the bound', async () => {
    const registry = loadProducerRegistry('config/producer-registry.example.json', 'development');
    const validator = loadEventSchema();
    const db = queryable(app);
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
    const logger: SafeLogger = {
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
      insertEvent: async (record): Promise<EventInsertOutcome> => {
        const client = await app.connect();
        let terminalError: unknown;
        client.on('error', (error) => {
          terminalError = error;
        });
        try {
          await client.query("SET transaction_timeout = '100ms'");
          await client.query('BEGIN');
          const outcome = await insertAcceptedEvent(queryable(client), record);
          if (outcome.class !== 'accepted') {
            return outcome;
          }
          await sleep(250);
          await client.query('COMMIT');
          return outcome;
        } catch (error) {
          const info = readDatabaseError(error) ?? readDatabaseError(terminalError);
          expect(info?.code).toBe('25P04');
          await client.query('ROLLBACK').catch(() => undefined);
          return { class: 'dependency_unavailable', cause: '25P04' };
        } finally {
          client.release();
        }
      },
      persistRejection: (source) => persistRejection(db, budget, source),
      metrics: new PrometheusIngestMetrics(),
      logger,
      clock: new SystemClock(),
      sleeper: new SystemSleeper(),
      transientMaxAttempts: 1,
      transientBackoffMs: [1],
    });

    const fake = fakeAdapter();
    const consumer = new IngestionConsumer({
      adapter: fake.adapter,
      processor,
      metrics: new PrometheusIngestMetrics(),
      logger,
      clock: new SystemClock(),
      sleeper: new SystemSleeper(),
      dependencyProbe: async () => {
        await db.query('SELECT 1');
      },
      config: {
        consumerUrl: 'amqp://unused',
        exchange: 'audit.events',
        queue: 'audit.events.ingest',
        prefetch: 1,
        reconnectBackoff: { initialMs: 1, maxMs: 5 },
        probeBackoff: { initialMs: 1, maxMs: 5 },
      },
    });

    const valid = event();
    await consumer.start();
    fake.channel.deliver({
      body: Buffer.from(JSON.stringify(valid), 'utf8'),
      messageId: uuid(),
      userId: 'audit-producer-dev',
      deliveryTag: 1,
      redelivered: false,
      deliveryCount: 1,
      raw: {},
    });
    await consumer.drain();
    await consumer.stop();

    expect(fake.channel.ack).not.toHaveBeenCalled();
    expect(fake.channel.nack).toHaveBeenCalledWith(expect.anything(), true);
    expect(fake.channel.cancel).toHaveBeenCalled();
    const row = await app.query(
      'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
      [valid['eventId']],
    );
    expect(row.rowCount).toBe(0);
    const rejection = await app.query(
      'SELECT 1 FROM ingestion_rejections WHERE "eventId" = $1',
      [valid['eventId']],
    );
    expect(rejection.rowCount).toBe(0);
  }, 30_000);
});
