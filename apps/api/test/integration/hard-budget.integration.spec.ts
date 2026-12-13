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
import { assertRejectionBudgetStartupAllowed } from '../../src/rejection/startup.js';
import { classifyDelivery } from '../../src/validation/delivery-classifier.js';
import { loadEventSchema } from '../../src/validation/event-schema.js';
import {
  adminManagement,
  connectConfirm,
  integrationEnabled,
  producerUrl,
  waitFor,
} from './broker-helpers.js';
import { appPool, queryable, uuid } from './helpers.js';

describe.skipIf(!integrationEnabled)('hard-budget startup gate and operator recovery', () => {
  let app: Pool;
  let db: Queryable;

  beforeAll(() => {
    app = appPool();
    db = queryable(app);
  });

  afterAll(async () => {
    await app.end();
  });

  function budget(maxRows: number, maxBytes: number): RejectionBudgetService {
    return new RejectionBudgetService(
      {
        maxRows,
        maxBytes,
        writeRatePerSecond: 1000,
        alertRatio: 0.8,
        reseedIntervalSeconds: 60,
      },
      new SystemClock(),
    );
  }

  function consumerFor(service: RejectionBudgetService): IngestionConsumer {
    const registry = loadProducerRegistry('config/producer-registry.example.json', 'development');
    const validator = loadEventSchema();
    const metrics = new PrometheusIngestMetrics();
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
      persistRejection: (source) => persistRejection(db, service, source),
      metrics,
      logger,
      clock: new SystemClock(),
      sleeper: new SystemSleeper(),
      transientMaxAttempts: 3,
      transientBackoffMs: [10, 20, 50],
      rejectionBudget: () => ({
        rows: service.rowCount,
        ratio: Math.max(service.rowBudgetRatio, service.byteBudgetRatio),
      }),
    });
    return new IngestionConsumer({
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
  }

  async function publishDuplicateBacklog(body: Buffer, messageId: string): Promise<void> {
    for (let index = 0; index < 2; index += 1) {
      const { model, channel } = await connectConfirm(producerUrl());
      try {
        await channel.publish('audit.events', 'audit.event.v1', body, {
          persistent: true,
          messageId,
          userId: 'audit-producer-dev',
        });
        await channel.waitForConfirms();
      } finally {
        await model.close().catch(() => undefined);
      }
    }
  }

  async function queueDepth(): Promise<number> {
    const queue = await adminManagement().get<{ messages: number }>(
      '/api/queues/%2F/audit.events.ingest',
    );
    return queue?.messages ?? 0;
  }

  it('refuses an exhausted startup, then a raised budget drains the backlog once', async () => {
    await waitFor(async () => ((await queueDepth()) === 0 ? true : undefined), 10_000);
    const counts = await loadRejectionBudgetCounts(db);
    const exhausted = budget(counts.rows, counts.bytes + 1_000_000_000);
    exhausted.seed(counts);
    expect(exhausted.paused).toBe(true);
    expect(() => assertRejectionBudgetStartupAllowed(exhausted)).toThrow(/startup refused/);

    const body = Buffer.from(
      JSON.stringify({ invalidMatrix: true, nonce: uuid(), token: 'masked' }),
    );
    const messageId = randomUUID();
    await publishDuplicateBacklog(body, messageId);

    const raised = budget(counts.rows + 10, counts.bytes + 1_000_000_000);
    raised.seed(await loadRejectionBudgetCounts(db));
    expect(raised.rowCount).toBe(counts.rows);
    expect(raised.byteCount).toBe(counts.bytes);
    expect(() => assertRejectionBudgetStartupAllowed(raised)).not.toThrow();

    const consumer = consumerFor(raised);
    try {
      await consumer.start();
      const digest = sha256Digest(body);
      await waitFor(async () => {
        const result = await app.query(
          'SELECT count(*)::int AS count FROM ingestion_rejections WHERE "bodySha256" = $1',
          [digest],
        );
        return result.rows[0]?.count === 1 ? true : undefined;
      }, 20_000);
      await waitFor(async () => ((await queueDepth()) === 0 ? true : undefined), 20_000);
      const paused = await ingestPaused.get();
      expect(paused.values[0]?.value).toBe(0);
      expect(raised.rowCount).toBe(counts.rows + 1);

      const rows = await app.query(
        'SELECT count(*)::int AS count FROM ingestion_rejections WHERE "bodySha256" = $1',
        [digest],
      );
      expect(rows.rows[0]?.count).toBe(1);
    } finally {
      await consumer.stop();
    }

    expect(exhausted.paused).toBe(true);
    expect(() => assertRejectionBudgetStartupAllowed(exhausted)).toThrow(/startup refused/);
  }, 60_000);
});
