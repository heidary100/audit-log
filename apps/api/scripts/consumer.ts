/**
 * Thin runtime wrapper around the covered ingestion consumer. Configuration,
 * validation, redaction, persistence and pause state all live in src.
 */
import { config as loadEnv } from 'dotenv';
import { createServer } from 'node:http';
import { Pool } from 'pg';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAmqplibConsumerAdapter } from '../src/amqp/amqplib-consumer-adapter.js';
import { SystemClock, SystemSleeper } from '../src/common/clock.js';
import { validateEnv } from '../src/config/env.validation.js';
import { assertRuntimeTransactionTimeout } from '../src/config/transaction-timeout.js';
import { prepareAcceptedEvent } from '../src/ingestion/accepted-event.js';
import { IngestionConsumer } from '../src/ingestion/consumer.js';
import { MessageProcessor } from '../src/ingestion/message-processor.js';
import { loadProducerRegistry } from '../src/ingestion/producer-registry.js';
import { PrometheusIngestMetrics } from '../src/metrics/ingest-metrics.js';
import { metricsRegistry } from '../src/metrics/metrics.registry.js';
import { NestSafeLogger } from '../src/observability/safe-logger.js';
import { insertAcceptedEvent } from '../src/persistence/event-repository.js';
import type { Queryable } from '../src/persistence/queryable.js';
import { loadRejectionBudgetCounts } from '../src/rejection/budget-seed.js';
import { RejectionBudgetService } from '../src/rejection/budget-service.js';
import { persistRejection } from '../src/rejection/rejection-store.js';
import { assertRejectionBudgetStartupAllowed } from '../src/rejection/startup.js';
import { classifyDelivery } from '../src/validation/delivery-classifier.js';
import { loadEventSchema } from '../src/validation/event-schema.js';

const appDir = dirname(fileURLToPath(import.meta.url));
loadEnv({
  path: [resolve(appDir, '../../../.env'), resolve(appDir, '../.env')],
  quiet: true,
});

async function main(): Promise<void> {
  const runtime = validateEnv(process.env);
  const pool = new Pool({ connectionString: runtime.DATABASE_URL });
  const db = pool as unknown as Queryable;
  let poolClosed = false;
  let reseedTimer: ReturnType<typeof setInterval> | undefined;
  let metricsServer: ReturnType<typeof createServer> | undefined;
  let consumer: IngestionConsumer | undefined;

  const closePoolOnce = async (): Promise<void> => {
    if (poolClosed) {
      return;
    }
    poolClosed = true;
    await pool.end();
  };

  try {
    // The ingestion transaction bound is enforced on the same audit_app role
    // as the API. Prove the live inherited setting before starting consumption.
    await assertRuntimeTransactionTimeout(
      {
        lagSeconds: runtime.INGEST_VISIBILITY_LAG_SECONDS,
        transactionTimeoutMs: runtime.INGEST_TRANSACTION_TIMEOUT_MS,
      },
      async () => (await pool.query('SHOW transaction_timeout')).rows,
    );

    const clock = new SystemClock();
    const sleeper = new SystemSleeper();
    const metrics = new PrometheusIngestMetrics();
    const logger = new NestSafeLogger();
    const registry = loadProducerRegistry(runtime.PRODUCER_REGISTRY_FILE, runtime.NODE_ENV);
    const validator = loadEventSchema(runtime.EVENT_SCHEMA_PATH);
    const budget = new RejectionBudgetService(
      {
        maxRows: runtime.REJECTION_STORE_MAX_ROWS,
        maxBytes: runtime.REJECTION_STORE_MAX_BYTES,
        writeRatePerSecond: runtime.REJECTION_STORE_WRITE_RATE_PER_SECOND,
        alertRatio: runtime.REJECTION_STORE_ALERT_RATIO,
        reseedIntervalSeconds: runtime.REJECTION_STORE_RESEED_INTERVAL_SECONDS,
      },
      clock,
    );
    budget.seed(await loadRejectionBudgetCounts(db));
    assertRejectionBudgetStartupAllowed(budget);
    metrics.syncRejectionBudget(
      budget.rowCount,
      Math.max(budget.rowBudgetRatio, budget.byteBudgetRatio),
    );

    // Periodic reconciliation of the in-process counter against the durable
    // store. A due reseed may raise the hard-pause latch but never clears it;
    // only an operator budget raise plus process recreation can resume.
    reseedTimer = setInterval(() => {
      void loadRejectionBudgetCounts(db)
        .then((counts) => {
          if (budget.reseedIfDue(counts)) {
            metrics.syncRejectionBudget(
              budget.rowCount,
              Math.max(budget.rowBudgetRatio, budget.byteBudgetRatio),
            );
          }
        })
        .catch(() => undefined);
    }, runtime.REJECTION_STORE_RESEED_INTERVAL_SECONDS * 1000);
    reseedTimer.unref();

    const processor = new MessageProcessor({
      classify: (input) =>
        classifyDelivery(input, {
          registry,
          validator,
          maxPayloadBytes: runtime.MAX_EVENT_PAYLOAD_BYTES,
          maxJsonDepth: runtime.MAX_EVENT_JSON_DEPTH,
        }),
      prepare: prepareAcceptedEvent,
      insertEvent: (record) => insertAcceptedEvent(db, record),
      persistRejection: (source) => persistRejection(db, budget, source),
      metrics,
      logger,
      clock,
      sleeper,
      transientMaxAttempts: runtime.INGEST_TRANSIENT_MAX_ATTEMPTS,
      transientBackoffMs: runtime.INGEST_TRANSIENT_BACKOFF_MS,
      rejectionBudget: () => ({
        rows: budget.rowCount,
        ratio: Math.max(budget.rowBudgetRatio, budget.byteBudgetRatio),
      }),
    });

    consumer = new IngestionConsumer({
      adapter: createAmqplibConsumerAdapter(),
      processor,
      metrics,
      logger,
      clock,
      sleeper,
      dependencyProbe: async () => {
        await db.query('SELECT 1');
      },
      config: {
        consumerUrl: runtime.AMQP_CONSUMER_URL,
        exchange: runtime.RABBITMQ_EVENT_EXCHANGE,
        queue: runtime.RABBITMQ_EVENT_QUEUE,
        prefetch: runtime.AMQP_PREFETCH,
        reconnectBackoff: {
          initialMs: runtime.AMQP_RECONNECT_INITIAL_MS,
          maxMs: runtime.AMQP_RECONNECT_MAX_MS,
        },
        probeBackoff: {
          initialMs: runtime.INGEST_PROBE_INITIAL_MS,
          maxMs: runtime.INGEST_PROBE_MAX_MS,
        },
      },
    });

    await consumer.start();
    const metricsPort = Number(process.env['CONSUMER_METRICS_PORT'] ?? '3101');
    metricsServer = createServer(async (request, response) => {
      if (request.url !== '/metrics') {
        response.statusCode = 404;
        response.end('not found');
        return;
      }
      response.setHeader('Content-Type', metricsRegistry.contentType);
      response.end(await metricsRegistry.metrics());
    });
    metricsServer.listen(metricsPort, '127.0.0.1');
    process.stdout.write(
      `Ingestion consumer started; metrics http://127.0.0.1:${metricsPort}/metrics\n`,
    );

    let shuttingDown = false;
    const shutdown = async (): Promise<void> => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      if (reseedTimer !== undefined) {
        clearInterval(reseedTimer);
      }
      metricsServer?.close();
      await consumer?.stop();
      await closePoolOnce();
      process.stdout.write('Ingestion consumer stopped\n');
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
  } catch (error) {
    // A startup failure before a normal shutdown must not leave the pg pool
    // open (and its idle socket keeping the event loop alive).
    if (reseedTimer !== undefined) {
      clearInterval(reseedTimer);
    }
    metricsServer?.close();
    await consumer?.stop().catch(() => undefined);
    await closePoolOnce().catch(() => undefined);
    throw error;
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Consumer startup failed: ${message}\n`);
  process.exitCode = 1;
});
