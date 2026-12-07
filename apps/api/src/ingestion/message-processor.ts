import type { Clock, Sleeper } from '../common/clock.js';
import type { IngestMetrics } from '../metrics/ingest-metrics.js';
import type { SafeLogger } from '../observability/safe-logger.js';
import type { RejectionBudgetDecision } from '../rejection/budget-service.js';
import type { RejectionSource } from '../rejection/rejection-builder.js';
import type { RejectionStoreOutcome } from '../rejection/rejection-store.js';
import type {
  AcceptedEventRecord,
  EventActionValue,
  EventInsertOutcome,
  EventOutcomeValue,
  EventCategoryValue,
  ActorTypeValue,
  SourceEnvironmentValue,
} from '../persistence/event-repository.js';
import type { DeliveryOutcome } from '../validation/delivery-classifier.js';
import type { RejectionReason, ValidationDetail } from '../validation/errors.js';
import { isJsonObject, type JsonObject, type JsonValue } from '../validation/json.js';
import type { PreparedEvent } from './accepted-event.js';

export interface IngestMessageInput {
  readonly brokerUserId: string | null | undefined;
  readonly messageId: string | undefined;
  readonly body: Uint8Array;
}

export type IngestOutcome =
  | { readonly class: 'accepted'; readonly eventId: string; readonly receivedAt: Date }
  | { readonly class: 'duplicate' }
  | {
      readonly class: 'rejected';
      readonly reason: RejectionReason;
      readonly detail: ValidationDetail[];
      readonly disposition: 'stored' | 'duplicate';
    }
  | {
      readonly class: 'paused';
      readonly cause: string;
      readonly decision?: RejectionBudgetDecision;
    };

export interface MessageProcessorDependencies {
  readonly classify: (input: { brokerUserId: string | null | undefined; body: Uint8Array }) => DeliveryOutcome;
  readonly prepare: (event: JsonValue) => PreparedEvent;
  readonly insertEvent: (record: AcceptedEventRecord) => Promise<EventInsertOutcome>;
  readonly persistRejection: (source: RejectionSource) => Promise<RejectionStoreOutcome>;
  readonly metrics: IngestMetrics;
  readonly logger: SafeLogger;
  readonly clock: Clock;
  readonly sleeper: Sleeper;
  readonly transientMaxAttempts: number;
  readonly transientBackoffMs: readonly number[];
  readonly rejectionBudget?: () => { readonly rows: number; readonly ratio: number };
}

function optionalString(value: JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

function childObject(value: JsonObject, key: string): JsonObject | undefined {
  const child = value[key];
  return isJsonObject(child) ? child : undefined;
}

function toRecord(producerId: string, prepared: PreparedEvent): AcceptedEventRecord {
  const event = prepared.event;
  const source = childObject(event, 'source');
  const actor = childObject(event, 'actor');
  const entity = childObject(event, 'entity');
  const context = childObject(event, 'context');
  const batch = childObject(event, 'batch');

  return {
    eventId: event['eventId'] as string,
    producerId,
    contentHash: prepared.contentHash,
    schemaVersion: event['schemaVersion'] as string,
    event,
    redactedPaths: prepared.redactedPaths,
    occurredAt: event['occurredAt'] as string,
    category: event['category'] as EventCategoryValue,
    action: event['action'] as EventActionValue,
    outcome: event['outcome'] as EventOutcomeValue,
    sourceProduct: source?.['product'] as string,
    sourceEnvironment: source?.['environment'] as SourceEnvironmentValue,
    actorType: actor?.['type'] as ActorTypeValue,
    actorId: optionalString(actor?.['id']),
    actorIdentifier: optionalString(actor?.['identifier']),
    entityType: optionalString(entity?.['type']),
    entityId: optionalString(entity?.['id']),
    requestId: optionalString(context?.['requestId']),
    correlationId: optionalString(context?.['correlationId']),
    batchId: optionalString(batch?.['batchId']),
    batchSequence: typeof batch?.['sequence'] === 'number' ? batch['sequence'] : null,
    batchTotal: typeof batch?.['total'] === 'number' ? batch['total'] : null,
  };
}

/**
 * End-to-end processing of one delivery after transport classification:
 * accepted → redact/canonicalize/hash → event insert (with bounded transient
 * retries) → outcome; rejected → masked rejection row. Only accepted,
 * duplicate and committed/confirmed-rejection outcomes are acknowledgeable.
 */
export class MessageProcessor {
  private readonly dependencies: MessageProcessorDependencies;

  constructor(dependencies: MessageProcessorDependencies) {
    this.dependencies = dependencies;
  }

  private async insertWithRetries(record: AcceptedEventRecord): Promise<EventInsertOutcome> {
    let attempt = 1;
    for (;;) {
      const outcome = await this.dependencies.insertEvent(record);
      if (outcome.class !== 'transient_failure') {
        return outcome;
      }
      if (attempt >= this.dependencies.transientMaxAttempts) {
        return outcome;
      }
      const index = Math.min(attempt - 1, this.dependencies.transientBackoffMs.length - 1);
      await this.dependencies.sleeper.sleep(this.dependencies.transientBackoffMs[index] as number);
      attempt += 1;
    }
  }

  private async persist(
    source: RejectionSource,
  ): Promise<IngestOutcome> {
    const outcome = await this.dependencies.persistRejection(source);
    if (outcome.class === 'stored' || outcome.class === 'duplicate') {
      this.dependencies.metrics.recordResult('rejected');
      this.dependencies.metrics.recordRejection(source.reason);
      if (outcome.class === 'duplicate') {
        this.dependencies.metrics.recordRejectionDuplicate();
      } else {
        const snapshot = this.dependencies.rejectionBudget?.();
        if (snapshot !== undefined) {
          this.dependencies.metrics.syncRejectionBudget(snapshot.rows, snapshot.ratio);
        }
      }
      this.dependencies.logger.rejection({
        reason: source.reason,
        detail: source.detail ?? [],
        ...(source.producerId === null || source.producerId === undefined
          ? {}
          : { producerId: source.producerId }),
        ...(source.brokerUserId === null || source.brokerUserId === undefined
          ? {}
          : { brokerUserId: source.brokerUserId }),
      });
      return {
        class: 'rejected',
        reason: source.reason,
        detail: [...(source.detail ?? [])],
        disposition: outcome.class,
      };
    }
    if (outcome.class === 'budget_paused') {
      this.dependencies.metrics.recordPause(true);
      return { class: 'paused', cause: outcome.decision.kind, decision: outcome.decision };
    }
    this.dependencies.metrics.recordDependencyOutage();
    return { class: 'paused', cause: outcome.cause };
  }

  private async processingFailed(
    input: IngestMessageInput,
    parsed: JsonValue | undefined,
    producerId: string | undefined,
  ): Promise<IngestOutcome> {
    return this.persist({
      reason: 'PROCESSING_FAILED',
      rawBody: input.body,
      parsed,
      producerId,
      brokerUserId: input.brokerUserId,
      amqpMessageId: input.messageId,
      detail: [{ path: '/', keyword: 'transientFailure' }],
    });
  }

  private async handleAccepted(
    input: IngestMessageInput,
    producerId: string,
    event: JsonValue,
  ): Promise<IngestOutcome> {
    const prepared = this.dependencies.prepare(event);
    const record = toRecord(producerId, prepared);
    if (prepared.redactedPaths.length > 0) {
      this.dependencies.metrics.recordRedactions(prepared.redactedPaths.length);
    }

    const outcome = await this.insertWithRetries(record);
    if (outcome.class === 'accepted') {
      this.dependencies.metrics.recordResult('accepted');
      const lagSeconds =
        (outcome.receivedAt.getTime() - Date.parse(record.occurredAt)) / 1000;
      this.dependencies.metrics.recordReceiptLag(lagSeconds);
      return { class: 'accepted', eventId: record.eventId, receivedAt: outcome.receivedAt };
    }
    if (outcome.class === 'duplicate') {
      this.dependencies.metrics.recordResult('duplicate');
      return { class: 'duplicate' };
    }
    if (outcome.class === 'rejected') {
      if (outcome.reason === 'CONFLICTING_EVENT_ID') {
        this.dependencies.logger.securityAlert({
          eventId: record.eventId,
          producerId,
          reason: outcome.reason,
        });
      }
      return this.persist({
        reason: outcome.reason,
        rawBody: input.body,
        parsed: prepared.event,
        producerId,
        brokerUserId: input.brokerUserId,
        amqpMessageId: input.messageId,
      });
    }
    if (outcome.class === 'transient_failure') {
      return this.processingFailed(input, prepared.event, producerId);
    }
    this.dependencies.metrics.recordDependencyOutage();
    return { class: 'paused', cause: outcome.cause };
  }

  private async handleRejected(
    input: IngestMessageInput,
    rejected: Extract<DeliveryOutcome, { class: 'rejected' }>,
  ): Promise<IngestOutcome> {
    return this.persist({
      reason: rejected.reason,
      rawBody: input.body,
      ...(rejected.parsed === undefined ? {} : { parsed: rejected.parsed }),
      ...(rejected.producerId === undefined ? {} : { producerId: rejected.producerId }),
      brokerUserId: input.brokerUserId,
      amqpMessageId: input.messageId,
      detail: rejected.detail,
    });
  }

  async process(input: IngestMessageInput): Promise<IngestOutcome> {
    const started = this.dependencies.clock.now();
    try {
      const classified = this.dependencies.classify({
        brokerUserId: input.brokerUserId,
        body: input.body,
      });
      if (classified.class === 'accepted') {
        return await this.handleAccepted(input, classified.producerId, classified.event);
      }
      if (classified.class === 'rejected') {
        return await this.handleRejected(input, classified);
      }
      // The deterministic synchronous classifier never returns these classes.
      return { class: 'paused', cause: classified.class };
    } finally {
      this.dependencies.metrics.recordProcessing(
        Math.max(0, this.dependencies.clock.now() - started) / 1000,
      );
    }
  }
}
