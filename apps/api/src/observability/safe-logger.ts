import { Logger } from '@nestjs/common';
import type { RejectionReason, ValidationDetail } from '../validation/errors.js';

export interface SecurityAlert {
  readonly eventId?: string;
  readonly producerId?: string;
  readonly reason: string;
}

export interface RejectionLog {
  readonly reason: RejectionReason;
  readonly detail: readonly ValidationDetail[];
  readonly eventId?: string;
  readonly producerId?: string;
  readonly brokerUserId?: string;
}

export interface OutageLog {
  readonly cause: string;
  readonly paused: boolean;
}

export type InternalFailurePhase = 'processing' | 'settlement';

export type InternalFailureSettlement =
  | 'rejected'
  | 'channel_unavailable'
  | 'reject_failed'
  | 'ack_failed'
  | 'settlement_failed';

/**
 * Fully bounded internal-failure event. It deliberately accepts no exception
 * message, error name, stack, SQL text, header, body, token or producer field.
 */
export interface InternalFailureLog {
  readonly phase: InternalFailurePhase;
  readonly settlement: InternalFailureSettlement;
  readonly deliveryCount?: number;
  readonly redelivered?: boolean;
}

/**
 * C-12/O2 operational query log: method, route template, status and duration
 * only. No subject, token, query value or result count is accepted.
 */
export interface QueryLog {
  readonly method: string;
  readonly route: string;
  readonly status: number;
  readonly durationMs: number;
}

export interface SafeLogger {
  securityAlert(alert: SecurityAlert): void;
  rejection(log: RejectionLog): void;
  outage(log: OutageLog): void;
  internalFailure(log: InternalFailureLog): void;
  query(log: QueryLog): void;
}

interface LoggerLike {
  warn(message: Record<string, unknown>, context?: string): void;
  error(message: Record<string, unknown>, context?: string): void;
}

/**
 * Structured logger restricted to identifiers, reason and paths. Message
 * bodies, payload values, secrets, stacks, bodySha256 and rejectionKey are
 * never passed here.
 */
export class NestSafeLogger implements SafeLogger {
  private readonly logger: LoggerLike;

  constructor(logger: LoggerLike = new Logger('Ingestion')) {
    this.logger = logger;
  }

  securityAlert(alert: SecurityAlert): void {
    this.logger.warn(
      {
        event: 'ingestion_security_alert',
        reason: alert.reason,
        eventId: alert.eventId,
        producerId: alert.producerId,
      },
      'Ingestion',
    );
  }

  rejection(log: RejectionLog): void {
    this.logger.warn(
      {
        event: 'ingestion_rejection',
        reason: log.reason,
        paths: log.detail.map((item) => item.path),
        eventId: log.eventId,
        producerId: log.producerId,
        brokerUserId: log.brokerUserId,
      },
      'Ingestion',
    );
  }

  outage(log: OutageLog): void {
    this.logger.error(
      { event: 'ingestion_outage', cause: log.cause, paused: log.paused },
      'Ingestion',
    );
  }

  internalFailure(log: InternalFailureLog): void {
    this.logger.error(
      {
        event: 'ingestion_internal_failure',
        phase: log.phase,
        settlement: log.settlement,
        ...(log.deliveryCount === undefined ? {} : { deliveryCount: log.deliveryCount }),
        ...(log.redelivered === undefined ? {} : { redelivered: log.redelivered }),
      },
      'Ingestion',
    );
  }

  query(log: QueryLog): void {
    this.logger.warn(
      {
        event: 'query_request',
        method: log.method,
        route: log.route,
        status: log.status,
        durationMs: log.durationMs,
      },
      'Query',
    );
  }
}
