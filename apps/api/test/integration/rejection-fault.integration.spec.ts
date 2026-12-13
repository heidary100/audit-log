import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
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
import { appPool, migrationPool, queryable, uuid } from './helpers.js';

describe.skipIf(!integrationEnabled)('rejection-write fault injection (test-only trigger)', () => {
  let app: Pool;
  let migrator: Pool;
  let db: Queryable;

  beforeAll(() => {
    app = appPool();
    migrator = migrationPool();
    db = queryable(app);
  });

  afterAll(async () => {
    await app.end();
    await migrator.end();
  });

  async function queueDepth(): Promise<number> {
    const queue = await adminManagement().get<{ messages: number }>(
      '/api/queues/%2F/audit.events.ingest',
    );
    return queue?.messages ?? 0;
  }

  it('pauses without ack, then recovers once, after the trigger is removed', async () => {
    await waitFor(async () => ((await queueDepth()) === 0 ? true : undefined), 10_000);
    const counts = await loadRejectionBudgetCounts(db);
    const budget = new RejectionBudgetService(
      {
        maxRows: counts.rows + 10,
        maxBytes: counts.bytes + 1_000_000_000,
        writeRatePerSecond: 1000,
        alertRatio: 0.8,
        reseedIntervalSeconds: 60,
      },
      new SystemClock(),
    );
    budget.seed(counts);
    assertRejectionBudgetStartupAllowed(budget);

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
      persistRejection: (source) => persistRejection(db, budget, source),
      metrics,
      logger,
      clock: new SystemClock(),
      sleeper: new SystemSleeper(),
      transientMaxAttempts: 3,
      transientBackoffMs: [10, 20, 50],
      rejectionBudget: () => ({
        rows: budget.rowCount,
        ratio: Math.max(budget.rowBudgetRatio, budget.byteBudgetRatio),
      }),
    });
    const consumer = new IngestionConsumer({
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

    const suffix = uuid().replace(/-/g, '').slice(0, 16);
    const functionName = `audit_test_fail_rejection_insert_${suffix}`;
    const triggerName = `audit_test_fail_rejection_insert_${suffix}`;
    const body = Buffer.from(
      JSON.stringify({ triggerInjection: true, nonce: uuid(), password: 'masked' }),
    );
    const messageId = randomUUID();
    const digest = sha256Digest(body);

    let triggerInstalled = false;
    try {
      await migrator.query(
        `CREATE OR REPLACE FUNCTION "${functionName}"() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN RAISE EXCEPTION 'injected rejection write failure'; END $$;`,
      );
      await migrator.query(
        `CREATE TRIGGER "${triggerName}" BEFORE INSERT ON ingestion_rejections
         FOR EACH ROW EXECUTE FUNCTION "${functionName}"();`,
      );
      triggerInstalled = true;

      await consumer.start();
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

      await waitFor(async () => {
        const paused = await ingestPaused.get();
        return paused.values[0]?.value === 1 ? true : undefined;
      }, 15_000);
      await waitFor(async () => ((await queueDepth()) > 0 ? true : undefined), 15_000);
      const rows = await app.query(
        'SELECT count(*)::int AS count FROM ingestion_rejections WHERE "bodySha256" = $1',
        [digest],
      );
      expect(rows.rows[0]?.count).toBe(0);
    } finally {
      if (triggerInstalled) {
        await migrator
          .query(`DROP TRIGGER IF EXISTS "${triggerName}" ON ingestion_rejections`)
          .catch(() => undefined);
        await migrator
          .query(`DROP FUNCTION IF EXISTS "${functionName}"()`)
          .catch(() => undefined);
      }
    }

    try {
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
      expect(budget.rowCount).toBe(counts.rows + 1);
    } finally {
      await consumer.stop();
    }
  }, 60_000);
});
