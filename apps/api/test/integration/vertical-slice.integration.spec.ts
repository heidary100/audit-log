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
import { ingestMessagesTotal, ingestPaused } from '../../src/metrics/metrics.registry.js';
import { insertAcceptedEvent } from '../../src/persistence/event-repository.js';
import type { Queryable } from '../../src/persistence/queryable.js';
import { loadRejectionBudgetCounts } from '../../src/rejection/budget-seed.js';
import { RejectionBudgetService } from '../../src/rejection/budget-service.js';
import { persistRejection } from '../../src/rejection/rejection-store.js';
import { classifyDelivery } from '../../src/validation/delivery-classifier.js';
import { loadEventSchema } from '../../src/validation/event-schema.js';
import { findStoredEvent } from '../../src/query/event-query-repository.js';
import { PgQueryDatabase } from '../../src/query/sql-database.js';
import type { SafeLogger } from '../../src/observability/safe-logger.js';
import { connectConfirm, integrationEnabled, producerUrl, waitFor } from './broker-helpers.js';
import { appPool, queryable, uuid } from './helpers.js';

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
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
    ...overrides,
  };
}

function bodyOf(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), 'utf8');
}

async function acceptedValue(): Promise<number> {
  const metricObject = await ingestMessagesTotal.get();
  const match = metricObject.values.find((entry) => entry.labels.result === 'accepted');
  return match?.value ?? 0;
}

describe.skipIf(!integrationEnabled)('vertical slice and mandatory invalid matrix through RabbitMQ', () => {
  let app: Pool;
  let db: Queryable;
  let consumer: IngestionConsumer;
  let processor: MessageProcessor;
  let queue: string;
  let routingKey: string;
  let metrics: PrometheusIngestMetrics;
  let logs: string[];
  let acceptedBefore: number;

  beforeAll(async () => {
    app = appPool();
    db = queryable(app);
    queue = 'audit.events.ingest';
    routingKey = 'audit.event.v1';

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
    logs = [];
    const logger: SafeLogger = {
      securityAlert: () => undefined,
      rejection: (log) => {
        logs.push(JSON.stringify(log));
      },
      outage: () => undefined,
      internalFailure: () => undefined,
      query: () => undefined,
    };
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
        queue,
        prefetch: 10,
        reconnectBackoff: { initialMs: 50, maxMs: 500 },
        probeBackoff: { initialMs: 50, maxMs: 500 },
      },
    });
    await consumer.start();
    acceptedBefore = await acceptedValue();
  }, 20_000);

  afterAll(async () => {
    await consumer.stop();
    await app.end();
  });

  async function publish(
    body: Buffer,
    messageId: string = randomUUID(),
    userId = 'audit-producer-dev',
  ) {
    const { model, channel } = await connectConfirm(producerUrl());
    try {
      await channel.publish('audit.events', routingKey, body, {
        persistent: true,
        mandatory: true,
        messageId,
        userId,
      });
      await channel.waitForConfirms();
    } finally {
      await model.close().catch(() => undefined);
    }
  }

  async function rejectionFor(body: Buffer): Promise<{ reason: string; redactedPayload: unknown } | undefined> {
    const digest = sha256Digest(body);
    return waitFor(async () => {
      const result = await app.query(
        'SELECT "reason", "redactedPayload" FROM ingestion_rejections WHERE "bodySha256" = $1',
        [digest],
      );
      return result.rows[0] as { reason: string; redactedPayload: unknown } | undefined;
    });
  }

  it('runs the valid vertical slice, persists a redacted canonical event and increments metrics', async () => {
    const validEvent = event({
      change: { before: {}, after: { password: 'secret' } },
      metadata: { token: 'secret-token' },
    });
    await publish(bodyOf(validEvent));
    const row = await waitFor(async () => {
      const result = await app.query(
        'SELECT "eventId", "producerId", "redactedPaths", event FROM audit_events WHERE "eventId" = $1::uuid',
        [validEvent['eventId']],
      );
      return result.rows[0] as Record<string, unknown> | undefined;
    });
    expect(row['producerId']).toBe('admin-console-dev');
    expect(row['redactedPaths']).toEqual(
      expect.arrayContaining(['/change/after/password', '/metadata/token']),
    );
    expect(JSON.stringify(row['event'])).not.toContain('secret-token');

    const acceptedAfter = await acceptedValue();
    expect(acceptedAfter).toBeGreaterThan(acceptedBefore);
  });

  it('classifies the invalid matrix, masks rejections and does not pause on single invalid messages', async () => {
    const cases: { label: string; body: Buffer; reason: string }[] = [
      { label: 'malformed', body: Buffer.from('{'), reason: 'MALFORMED_JSON' },
      {
        label: 'duplicate key',
        body: Buffer.from('{"schemaVersion":"1.0","schemaVersion":"1.0"}'),
        reason: 'MALFORMED_JSON',
      },
      {
        label: 'lone surrogate',
        body: Buffer.from('"\\ud800"'),
        reason: 'MALFORMED_JSON',
      },
      { label: 'non-finite', body: Buffer.from('1e400'), reason: 'MALFORMED_JSON' },
      {
        label: 'too deep',
        body: Buffer.from(`${'['.repeat(33)}0${']'.repeat(33)}`),
        reason: 'NESTING_TOO_DEEP',
      },
      {
        label: 'oversized',
        body: Buffer.alloc(65_537, 0x20),
        reason: 'PAYLOAD_TOO_LARGE',
      },
      {
        label: 'unsupported version',
        body: bodyOf(event({ schemaVersion: '2.0' })),
        reason: 'UNSUPPORTED_SCHEMA_VERSION',
      },
      {
        label: 'schema violation',
        body: bodyOf(event({ category: 'ENTITY', action: 'LOGIN' })),
        reason: 'SCHEMA_VIOLATION',
      },
      {
        label: 'unauthorized product',
        body: bodyOf(event({ source: { product: 'billing-admin', environment: 'development' } })),
        reason: 'PRODUCT_NOT_AUTHORIZED',
      },
      {
        label: 'R-01 authentication payload',
        body: bodyOf(
          event({
            category: 'AUTHENTICATION',
            action: 'LOGIN',
            outcome: 'FAILURE',
            entity: null,
            change: null,
            actor: { type: 'UNRESOLVED', identifier: 'typed-password' },
            metadata: { authentication: { username: 'undetected-secret' }, token: 'masked-token' },
            unexpected: true,
          }),
        ),
        reason: 'SCHEMA_VIOLATION',
      },
    ];

    for (const testCase of cases) {
      await publish(testCase.body);
      const rejection = await rejectionFor(testCase.body);
      expect(rejection?.reason, testCase.label).toBe(testCase.reason);
      if (testCase.label === 'R-01 authentication payload') {
        const payload = JSON.stringify(rejection?.redactedPayload);
        expect(payload).not.toContain('typed-password');
        expect(payload).not.toContain('masked-token');
        expect(payload).toContain('undetected-secret');
      }
    }

    const paused = await ingestPaused.get();
    expect(paused.values[0]?.value).toBe(0);
    expect(logs.join('\n')).not.toContain('typed-password');
    expect(logs.join('\n')).not.toContain('bodySha256');
    expect(logs.join('\n')).not.toContain('rejectionKey');
  }, 30_000);

  it('classifies conflicting eventId reuse and duplicate batch positions through the broker', async () => {
    const eventId = uuid();
    const first = event({ eventId, metadata: { version: 'first' } });
    await publish(bodyOf(first));
    await waitFor(async () => {
      const result = await app.query(
        'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
        [eventId],
      );
      return result.rowCount === 1 ? true : undefined;
    });

    const conflict = event({ eventId, metadata: { version: 'second' } });
    await publish(bodyOf(conflict));
    const conflictRejection = await rejectionFor(bodyOf(conflict));
    expect(conflictRejection?.reason).toBe('CONFLICTING_EVENT_ID');

    const batchId = uuid();
    const batchFirst = event({
      eventId: uuid(),
      batch: { batchId, sequence: 0, total: 2 },
    });
    await publish(bodyOf(batchFirst));
    await waitFor(async () => {
      const result = await app.query(
        'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
        [batchFirst['eventId']],
      );
      return result.rowCount === 1 ? true : undefined;
    });
    const batchSecond = event({
      eventId: uuid(),
      batch: { batchId, sequence: 0, total: 2 },
    });
    await publish(bodyOf(batchSecond));
    const batchRejection = await rejectionFor(bodyOf(batchSecond));
    expect(batchRejection?.reason).toBe('DUPLICATE_BATCH_SEQUENCE');
  }, 20_000);

  it('stores one rejection row for an ordinary AMQP redelivery with the same messageId', async () => {
    const body = bodyOf({ malformed: true, nonce: uuid() });
    const messageId = uuid();
    await publish(body, messageId);
    await rejectionFor(body);
    await publish(body, messageId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const digest = sha256Digest(body);
    const count = await app.query(
      'SELECT count(*)::int AS count FROM ingestion_rejections WHERE "bodySha256" = $1',
      [digest],
    );
    expect(count.rows[0]?.count).toBe(1);
  });

  it('treats a commit-without-ack crash redelivery as an idempotent duplicate', async () => {
    const validEvent = event({ eventId: uuid() });
    const body = bodyOf(validEvent);
    const messageId = uuid();
    const committed = await processor.process({
      brokerUserId: 'audit-producer-dev',
      messageId,
      body,
    });
    expect(committed.class).toBe('accepted');

    await publish(body, messageId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const count = await app.query(
      'SELECT count(*)::int AS count FROM audit_events WHERE "eventId" = $1::uuid',
      [validEvent['eventId']],
    );
    expect(count.rows[0]?.count).toBe(1);
  });

  it('treats a redelivery after commit as an idempotent duplicate', async () => {
    const validEvent = event({ eventId: uuid() });
    const body = bodyOf(validEvent);
    const messageId = uuid();
    await publish(body, messageId);
    await waitFor(async () => {
      const result = await app.query(
        'SELECT 1 FROM audit_events WHERE "eventId" = $1::uuid',
        [validEvent['eventId']],
      );
      return result.rowCount === 1 ? true : undefined;
    });
    const before = await app.query(
      'SELECT count(*)::int AS count FROM audit_events WHERE "eventId" = $1::uuid',
      [validEvent['eventId']],
    );
    await publish(body, messageId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const after = await app.query(
      'SELECT count(*)::int AS count FROM audit_events WHERE "eventId" = $1::uuid',
      [validEvent['eventId']],
    );
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);
  });

  it('stores and queries a failed LOGIN without the UNRESOLVED identifier and a LOGOUT', async () => {
    const failedLogin = event({
      eventId: uuid(),
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'FAILURE',
      entity: null,
      change: null,
      actor: { type: 'UNRESOLVED', identifier: 'typed-password' },
      metadata: {},
    });
    const logout = event({
      eventId: uuid(),
      category: 'AUTHENTICATION',
      action: 'LOGOUT',
      outcome: 'SUCCESS',
      entity: null,
      change: null,
      actor: { type: 'USER', id: 'user-1', identifier: 'synthetic.operator' },
      metadata: {},
    });
    await publish(bodyOf(failedLogin));
    await publish(bodyOf(logout));

    const repository = new PgQueryDatabase(app);
    for (const value of [failedLogin, logout]) {
      await waitFor(async () => {
        const stored = await findStoredEvent(repository, value['eventId'] as string);
        return stored === undefined ? undefined : true;
      });
    }

    const login = await findStoredEvent(repository, failedLogin['eventId'] as string);
    const loginEvent = login?.event as { actor?: Record<string, unknown> };
    expect(login?.redactedPaths).toContain('/actor/identifier');
    expect(loginEvent.actor?.identifier).toBeUndefined();
    expect(JSON.stringify(login)).not.toContain('typed-password');

    const logoutStored = await findStoredEvent(repository, logout['eventId'] as string);
    expect(logoutStored?.event).toMatchObject({
      category: 'AUTHENTICATION',
      action: 'LOGOUT',
      outcome: 'SUCCESS',
    });
  }, 20_000);
});
