import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NestSafeLogger } from './safe-logger.js';

describe('NestSafeLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs only identifiers, reasons and paths', () => {
    const warn = vi.fn();
    const error = vi.fn();
    const logger = new NestSafeLogger({ warn, error });

    logger.securityAlert({
      eventId: 'event-1',
      producerId: 'producer-1',
      reason: 'CONFLICTING_EVENT_ID',
    });
    logger.rejection({
      reason: 'SCHEMA_VIOLATION',
      detail: [{ path: '/change/after/password', keyword: 'type' }],
      eventId: 'event-2',
      producerId: 'producer-1',
      brokerUserId: 'audit-producer-dev',
    });
    logger.outage({ cause: '08006', paused: true });

    expect(warn).toHaveBeenCalledTimes(2);
    const rejection = warn.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(rejection).toEqual({
      event: 'ingestion_rejection',
      reason: 'SCHEMA_VIOLATION',
      paths: ['/change/after/password'],
      eventId: 'event-2',
      producerId: 'producer-1',
      brokerUserId: 'audit-producer-dev',
    });
    expect(JSON.stringify(rejection)).not.toContain('secret-value');
    expect(error).toHaveBeenCalledWith(
      { event: 'ingestion_outage', cause: '08006', paused: true },
      'Ingestion',
    );
  });

  it('uses the Nest logger by default', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    new NestSafeLogger().securityAlert({ reason: 'UNKNOWN_PRODUCER' });
    expect(warn).toHaveBeenCalledOnce();
  });

  it('logs only bounded internal-failure fields and never an error message', () => {
    const error = vi.fn();
    const logger = new NestSafeLogger({ warn: vi.fn(), error });

    logger.internalFailure({
      phase: 'processing',
      settlement: 'rejected',
      deliveryCount: 4,
      redelivered: true,
    });
    logger.internalFailure({ phase: 'settlement', settlement: 'ack_failed' });

    expect(error).toHaveBeenNthCalledWith(
      1,
      {
        event: 'ingestion_internal_failure',
        phase: 'processing',
        settlement: 'rejected',
        deliveryCount: 4,
        redelivered: true,
      },
      'Ingestion',
    );
    expect(error).toHaveBeenNthCalledWith(
      2,
      { event: 'ingestion_internal_failure', phase: 'settlement', settlement: 'ack_failed' },
      'Ingestion',
    );
    const serialized = JSON.stringify(error.mock.calls);
    expect(serialized).not.toMatch(/password|token|secret|select |stack/i);
  });

  it('logs only method, route template, status and duration for queries (C-12/O2)', () => {
    const warn = vi.fn();
    const logger = new NestSafeLogger({ warn, error: vi.fn() });
    logger.query({
      method: 'GET',
      route: '/v1/events',
      status: 200,
      durationMs: 12,
    });
    expect(warn).toHaveBeenCalledWith(
      {
        event: 'query_request',
        method: 'GET',
        route: '/v1/events',
        status: 200,
        durationMs: 12,
      },
      'Query',
    );
  });
});
