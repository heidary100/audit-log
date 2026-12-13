import { describe, expect, it, vi } from 'vitest';
import type { IngestMetrics } from '../metrics/ingest-metrics.js';
import type { SafeLogger } from '../observability/safe-logger.js';
import type { EventInsertOutcome } from '../persistence/event-repository.js';
import type { RejectionStoreOutcome } from '../rejection/rejection-store.js';
import { classifyDelivery } from '../validation/delivery-classifier.js';
import { loadEventSchema } from '../validation/event-schema.js';
import { prepareAcceptedEvent } from './accepted-event.js';
import { createProducerRegistry } from './producer-registry.js';
import { MessageProcessor } from './message-processor.js';

const registry = createProducerRegistry(
  {
    developmentOnly: true,
    producers: [
      {
        brokerUserId: 'audit-producer-dev',
        producerId: 'admin-console-dev',
        allowedSources: [{ product: 'admin-console', environment: 'development' }],
      },
    ],
  },
  'development',
);
const validator = loadEventSchema();
const encoder = new TextEncoder();

function event(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    occurredAt: '2026-12-05T09:41:00.000Z',
    source: { product: 'admin-console', environment: 'development' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'SUCCESS',
    actor: { type: 'USER', id: 'user-1', identifier: 'j.doe' },
    entity: { type: 'user', id: 'entity-1' },
    change: { before: {}, after: { password: 'secret' } },
    error: null,
    batch: null,
    metadata: { token: 'secret-token' },
    ...overrides,
  };
}

function bodyOf(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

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
    recordInternalFailure: vi.fn(),
    syncRejectionBudget: vi.fn(),
  };
}

function fakeLogger(): SafeLogger {
  return {
    securityAlert: vi.fn(),
    rejection: vi.fn(),
    outage: vi.fn(),
    internalFailure: vi.fn(),
    query: vi.fn(),
  };
}

function storedRejection(): RejectionStoreOutcome {
  return { class: 'stored', id: '1', receivedAt: new Date('2026-12-07T00:00:00Z') };
}

function processor(options: {
  insert?: (record: unknown) => Promise<EventInsertOutcome>;
  persist?: (source: unknown) => Promise<RejectionStoreOutcome>;
  metrics?: IngestMetrics;
  logger?: SafeLogger;
  rejectionBudget?: () => { rows: number; ratio: number };
} = {}) {
  const metrics = options.metrics ?? fakeMetrics();
  const logger = options.logger ?? fakeLogger();
  const sleeper = { sleep: vi.fn(async () => undefined) };
  const instance = new MessageProcessor({
    classify: (input) =>
      classifyDelivery(input, {
        registry,
        validator,
        maxPayloadBytes: 65536,
        maxJsonDepth: 32,
      }),
    prepare: prepareAcceptedEvent,
    insertEvent:
      options.insert ??
      (async () => ({
        class: 'accepted',
        id: '1',
        receivedAt: new Date('2026-12-07T00:00:00Z'),
      })),
    persistRejection: options.persist ?? (async () => storedRejection()),
    metrics,
    logger,
    clock: { now: () => 1000 },
    sleeper,
    transientMaxAttempts: 3,
    transientBackoffMs: [10, 20],
    ...(options.rejectionBudget === undefined ? {} : { rejectionBudget: options.rejectionBudget }),
  });
  return { instance, metrics, logger, sleeper };
}

describe('MessageProcessor', () => {
  it('accepts, redacts, records lag and returns the committed receipt time', async () => {
    const { instance, metrics, sleeper } = processor();
    const outcome = await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm-1',
      body: bodyOf(event()),
    });

    expect(outcome).toMatchObject({ class: 'accepted', eventId: event()['eventId'] });
    expect(metrics.recordResult).toHaveBeenCalledWith('accepted');
    expect(metrics.recordRedactions).toHaveBeenCalledWith(2);
    expect(metrics.recordReceiptLag).toHaveBeenCalledOnce();
    expect(metrics.recordProcessing).toHaveBeenCalledOnce();
    expect(sleeper.sleep).not.toHaveBeenCalled();
  });

  it('projects context, batch and nullable entity fields into the insert record', async () => {
    const insert = vi.fn(async () => ({
      class: 'accepted' as const,
      id: '1',
      receivedAt: new Date('2026-12-07T00:00:00Z'),
    }));
    const { instance } = processor({ insert });
    await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: bodyOf(
        event({
          category: 'AUTHENTICATION',
          action: 'LOGIN',
          entity: null,
          change: null,
          context: { requestId: 'req-1', correlationId: 'corr-1' },
          batch: {
            batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
            sequence: 0,
            total: 1,
          },
        }),
      ),
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: null,
        entityId: null,
        requestId: 'req-1',
        correlationId: 'corr-1',
        batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
        batchSequence: 0,
        batchTotal: 1,
      }),
    );
  });

  it('does not record redactions when nothing is masked', async () => {
    const { instance, metrics } = processor();
    await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm-1',
      body: bodyOf(event({ change: null, metadata: {} })),
    });
    expect(metrics.recordRedactions).not.toHaveBeenCalled();
  });

  it('returns duplicate for an idempotent insert', async () => {
    const { instance, metrics } = processor({
      insert: async () => ({ class: 'duplicate' }),
    });
    expect(await instance.process({ brokerUserId: 'audit-producer-dev', messageId: 'm', body: bodyOf(event()) })).toEqual(
      { class: 'duplicate' },
    );
    expect(metrics.recordResult).toHaveBeenCalledWith('duplicate');
  });

  it('writes a CONFLICTING_EVENT_ID rejection and emits a security alert', async () => {
    const { instance, metrics, logger } = processor({
      insert: async () => ({ class: 'rejected', reason: 'CONFLICTING_EVENT_ID' }),
      persist: async () => storedRejection(),
    });
    const outcome = await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: bodyOf(event()),
    });

    expect(outcome).toMatchObject({
      class: 'rejected',
      reason: 'CONFLICTING_EVENT_ID',
      disposition: 'stored',
    });
    expect(logger.securityAlert).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'CONFLICTING_EVENT_ID', producerId: 'admin-console-dev' }),
    );
    expect(metrics.recordRejection).toHaveBeenCalledWith('CONFLICTING_EVENT_ID');
    expect(metrics.recordResult).toHaveBeenCalledWith('rejected');
  });

  it('writes a batch/check rejection without a security alert', async () => {
    const { instance, logger } = processor({
      insert: async () => ({ class: 'rejected', reason: 'BATCH_SEQUENCE_OUT_OF_RANGE' }),
      persist: async () => storedRejection(),
    });
    const outcome = await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: bodyOf(event()),
    });
    expect(outcome).toMatchObject({ class: 'rejected', reason: 'BATCH_SEQUENCE_OUT_OF_RANGE' });
    expect(logger.securityAlert).not.toHaveBeenCalled();
  });

  it('retries transient event inserts with backoff before accepting', async () => {
    let attempts = 0;
    const { instance, sleeper } = processor({
      insert: async () => {
        attempts += 1;
        return attempts === 1
          ? { class: 'transient_failure', cause: '40001' }
          : { class: 'accepted', id: '1', receivedAt: new Date('2026-12-07T00:00:00Z') };
      },
    });
    expect(
      (await instance.process({ brokerUserId: 'audit-producer-dev', messageId: 'm', body: bodyOf(event()) }))
        .class,
    ).toBe('accepted');
    expect(sleeper.sleep).toHaveBeenCalledWith(10);
  });

  it('records PROCESSING_FAILED after exhausting transient retries', async () => {
    const { instance, sleeper, metrics } = processor({
      insert: async () => ({ class: 'transient_failure', cause: '57014' }),
      persist: async () => storedRejection(),
    });
    const outcome = await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: bodyOf(event()),
    });
    expect(outcome).toMatchObject({ class: 'rejected', reason: 'PROCESSING_FAILED' });
    expect(sleeper.sleep).toHaveBeenCalledTimes(2);
    expect(metrics.recordRejection).toHaveBeenCalledWith('PROCESSING_FAILED');
  });

  it('pauses when a transient rejection write cannot be committed', async () => {
    const { instance, metrics } = processor({
      insert: async () => ({ class: 'transient_failure', cause: '57014' }),
      persist: async () => ({ class: 'transient_failure', cause: '57014' }),
    });
    expect(
      await instance.process({ brokerUserId: 'audit-producer-dev', messageId: 'm', body: bodyOf(event()) }),
    ).toEqual({ class: 'paused', cause: '57014' });
    expect(metrics.recordDependencyOutage).toHaveBeenCalledOnce();
  });

  it('pauses when the event insert reports a dependency outage', async () => {
    const { instance, metrics } = processor({
      insert: async () => ({ class: 'dependency_unavailable', cause: '08006' }),
    });
    expect(
      await instance.process({ brokerUserId: 'audit-producer-dev', messageId: 'm', body: bodyOf(event()) }),
    ).toEqual({ class: 'paused', cause: '08006' });
    expect(metrics.recordDependencyOutage).toHaveBeenCalledOnce();
  });

  it('pauses when a rejection confirmation reports a dependency outage', async () => {
    const { instance, metrics } = processor({
      persist: async () => ({ class: 'dependency_unavailable', cause: '08006' }),
    });
    expect(
      await instance.process({
        brokerUserId: 'audit-producer-dev',
        messageId: 'm',
        body: bodyOf(event({ schemaVersion: '2.0' })),
      }),
    ).toEqual({ class: 'paused', cause: '08006' });
    expect(metrics.recordDependencyOutage).toHaveBeenCalledOnce();
  });

  it('persists a parseable classification rejection with parsed identity', async () => {
    const persist = vi.fn(async () => storedRejection());
    const insert = vi.fn(async () => ({
      class: 'accepted' as const,
      id: '1',
      receivedAt: new Date('2026-12-07T00:00:00Z'),
    }));
    const { instance, metrics } = processor({ persist, insert });
    const outcome = await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: bodyOf(event({ schemaVersion: '2.0' })),
    });
    expect(outcome).toMatchObject({ class: 'rejected', reason: 'UNSUPPORTED_SCHEMA_VERSION' });
    expect(insert).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'UNSUPPORTED_SCHEMA_VERSION',
        producerId: 'admin-console-dev',
        parsed: expect.objectContaining({ schemaVersion: '2.0' }),
      }),
    );
    expect(metrics.recordRejection).toHaveBeenCalledWith('UNSUPPORTED_SCHEMA_VERSION');
  });

  it('persists a pre-parse classification rejection without a parsed payload', async () => {
    const persist = vi.fn(async (source: unknown) => { void source; return storedRejection(); });
    const { instance } = processor({ persist });
    await instance.process({
      brokerUserId: 'unknown',
      messageId: 'm',
      body: encoder.encode('{'),
    });
    const source = persist.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(source).not.toHaveProperty('parsed');
    expect(source).not.toHaveProperty('producerId');
  });

  it('syncs rejection-store budget gauges only for a newly stored row', async () => {
    const snapshot = vi.fn(() => ({ rows: 1, ratio: 0.1 }));
    const stored = processor({ rejectionBudget: snapshot });
    await stored.instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: encoder.encode('{'),
    });
    expect(snapshot).toHaveBeenCalledOnce();
    expect(stored.metrics.syncRejectionBudget).toHaveBeenCalledWith(1, 0.1);

    const duplicate = processor({
      rejectionBudget: snapshot,
      persist: async () => ({
        class: 'duplicate',
        id: '1',
        receivedAt: new Date('2026-12-07T00:00:00Z'),
      }),
    });
    snapshot.mockClear();
    await duplicate.instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: encoder.encode('{'),
    });
    expect(snapshot).not.toHaveBeenCalled();
  });

  it('records duplicate rejection and does not double-count a new rejection', async () => {
    const { instance, metrics, logger } = processor({
      persist: async () => ({
        class: 'duplicate',
        id: '1',
        receivedAt: new Date('2026-12-07T00:00:00Z'),
      }),
    });
    const outcome = await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: encoder.encode('{'),
    });
    expect(outcome).toMatchObject({ class: 'rejected', disposition: 'duplicate' });
    expect(metrics.recordRejectionDuplicate).toHaveBeenCalledOnce();
    expect(logger.rejection).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'MALFORMED_JSON' }),
    );
  });

  it('returns a paused decision for the hard/rate budget', async () => {
    const { instance, metrics } = processor({
      persist: async () => ({
        class: 'budget_paused',
        decision: { kind: 'rate_limited', waitMs: 100 },
      }),
    });
    const outcome = await instance.process({
      brokerUserId: 'audit-producer-dev',
      messageId: 'm',
      body: encoder.encode('{'),
    });
    expect(outcome).toEqual({
      class: 'paused',
      cause: 'rate_limited',
      decision: { kind: 'rate_limited', waitMs: 100 },
    });
    expect(metrics.recordPause).toHaveBeenCalledWith(true);
  });

  it('pauses when the rejection write reports a dependency outage', async () => {
    const { instance, metrics } = processor({
      persist: async () => ({ class: 'dependency_unavailable', cause: '08006' }),
    });
    expect(
      await instance.process({ brokerUserId: 'audit-producer-dev', messageId: 'm', body: encoder.encode('{') }),
    ).toEqual({ class: 'paused', cause: '08006' });
    expect(metrics.recordDependencyOutage).toHaveBeenCalledOnce();
  });

  it('maps a defensive non-accepted classifier class to paused', async () => {
    const instance = new MessageProcessor({
      classify: () => ({ class: 'dependency_unavailable', cause: 'defensive' }),
      prepare: prepareAcceptedEvent,
      insertEvent: async () => ({ class: 'duplicate' }),
      persistRejection: async () => storedRejection(),
      metrics: fakeMetrics(),
      logger: fakeLogger(),
      clock: { now: () => 1000 },
      sleeper: { sleep: async () => undefined },
      transientMaxAttempts: 3,
      transientBackoffMs: [10],
    });
    expect(
      await instance.process({ brokerUserId: 'audit-producer-dev', messageId: 'm', body: bodyOf(event()) }),
    ).toEqual({ class: 'paused', cause: 'dependency_unavailable' });
  });

  it('omits absent identity fields from the structured rejection log', async () => {
    const logger = fakeLogger();
    const { instance } = processor({ logger });
    await instance.process({
      brokerUserId: undefined,
      messageId: undefined,
      body: encoder.encode('{'),
    });
    expect(logger.rejection).toHaveBeenCalledWith({
      reason: 'MISSING_PRODUCER_IDENTITY',
      detail: expect.any(Array),
    });
  });

  it('logs optional identifiers only when present', async () => {
    const persist = vi.fn(async () => storedRejection());
    const logger = fakeLogger();
    const { instance } = processor({ persist, logger });
    await instance.process({
      brokerUserId: 'unknown',
      messageId: 'm',
      body: bodyOf(event()),
    });
    expect(logger.rejection).toHaveBeenCalledWith({
      reason: 'UNKNOWN_PRODUCER',
      detail: expect.any(Array),
      brokerUserId: 'unknown',
    });
  });
});
