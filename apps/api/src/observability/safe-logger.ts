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

export interface SafeLogger {
  securityAlert(alert: SecurityAlert): void;
  rejection(log: RejectionLog): void;
  outage(log: OutageLog): void;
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
}
