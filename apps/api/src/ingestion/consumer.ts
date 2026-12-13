import type { Clock, Sleeper, BackoffPolicy } from '../common/clock.js';
import { backoffDelay } from '../common/clock.js';
import type { IngestMetrics } from '../metrics/ingest-metrics.js';
import type {
  InternalFailureSettlement,
  SafeLogger,
} from '../observability/safe-logger.js';
import type { RejectionBudgetDecision } from '../rejection/budget-service.js';
import type { AmqpAdapter, ConsumerChannel, ConsumerConnection, ConsumerDelivery } from '../amqp/types.js';
import type { IngestMessageInput, IngestOutcome } from './message-processor.js';

export class TopologyMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TopologyMismatchError';
  }
}

export interface ConsumerConfig {
  readonly consumerUrl: string;
  readonly exchange: string;
  readonly queue: string;
  readonly prefetch: number;
  readonly reconnectBackoff: BackoffPolicy;
  readonly probeBackoff: BackoffPolicy;
}

export interface DeliveryProcessor {
  process(input: IngestMessageInput): Promise<IngestOutcome>;
}

export interface IngestionConsumerDependencies {
  readonly adapter: AmqpAdapter;
  readonly processor: DeliveryProcessor;
  readonly metrics: IngestMetrics;
  readonly logger: SafeLogger;
  readonly clock: Clock;
  readonly sleeper: Sleeper;
  readonly dependencyProbe: () => Promise<void>;
  readonly config: ConsumerConfig;
}

/** Only durably stored/confirmed outcomes may be acknowledged. */
export function isAcknowledgeable(
  outcome: IngestOutcome,
): outcome is Exclude<IngestOutcome, { class: 'paused' }> {
  return outcome.class === 'accepted' || outcome.class === 'duplicate' || outcome.class === 'rejected';
}

interface TrackedDelivery {
  readonly delivery: ConsumerDelivery;
  readonly generation: number;
}

/**
 * Sequential at-least-once consumer. It verifies the pre-provisioned topology
 * passively, acknowledges only accepted/duplicate/committed-rejection outcomes,
 * and pauses with basic.cancel + basic.nack(requeue=true) for dependency,
 * storage or budget unavailability. An unexpected processing exception is a
 * sixth class: it is settled once with basic.reject(requeue=true) so the
 * broker's shared delivery count and dead-letter path bound it. Broker
 * connection loss reconnects with bounded backoff and resubscribes; it never
 * acknowledges an unstored message. Tracked deliveries carry their connection
 * generation so a recycled delivery tag from a new channel can never be
 * settled by a late completion from the old channel.
 */
export class IngestionConsumer {
  private readonly dependencies: IngestionConsumerDependencies;
  private connection: ConsumerConnection | undefined;
  private channel: ConsumerChannel | undefined;
  private consumerTag: string | undefined;
  private paused = false;
  private stopped = false;
  private connectionLost = false;
  private reconnecting = false;
  private generation = 0;
  private reconnectPromise: Promise<void> | undefined;
  private chain: Promise<void> = Promise.resolve();
  private readonly tracked = new Map<number, TrackedDelivery>();

  constructor(dependencies: IngestionConsumerDependencies) {
    this.dependencies = dependencies;
  }

  private async verifyTopology(channel: ConsumerChannel): Promise<void> {
    // AMQP passive declare verifies existence with the consumer's read
    // permission only. Argument-level comparison is performed by the
    // operator/bootstrap management verifier; the runtime never declares,
    // binds, deletes or alters topology.
    const { exchange, queue } = this.dependencies.config;
    try {
      await channel.checkExchange(exchange);
      await channel.checkQueue(queue);
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new TopologyMismatchError(
        `Broker topology verification failed for ${exchange}/${queue}: ${cause}. Operator repair is required; the consumer never declares, deletes or recreates topology.`,
      );
    }
  }

  private async subscribe(): Promise<void> {
    const channel = this.channel as ConsumerChannel;
    await this.verifyTopology(channel);
    await channel.prefetch(this.dependencies.config.prefetch);
    this.consumerTag = await channel.consume(
      this.dependencies.config.queue,
      (delivery) => this.enqueue(delivery),
      { noAck: false },
    );
  }

  private async connectOnce(): Promise<void> {
    const generation = (this.generation += 1);
    const connection = await this.dependencies.adapter.connect(
      this.dependencies.config.consumerUrl,
    );
    this.connection = connection;
    connection.onClose(() => this.handleConnectionLoss(generation));
    connection.onError(() => this.handleConnectionLoss(generation));
    const channel = await connection.createChannel();
    this.channel = channel;
    channel.onClose(() => this.handleConnectionLoss(generation));
    channel.onError(() => this.handleConnectionLoss(generation));
    channel.onCancel(() => this.handleConnectionLoss(generation));
    await this.subscribe();
    this.dependencies.metrics.recordPause(false);
  }

  private async connectWithRetry(): Promise<void> {
    let attempt = 0;
    while (!this.stopped) {
      try {
        await this.connectOnce();
        return;
      } catch (error) {
        if (error instanceof TopologyMismatchError) {
          throw error;
        }
        const cause = error instanceof Error ? error.message : String(error);
        this.dependencies.logger.outage({ cause, paused: true });
        await this.dependencies.sleeper.sleep(
          backoffDelay(attempt, this.dependencies.config.reconnectBackoff),
        );
        attempt += 1;
      }
    }
  }

  private handleConnectionLoss(generation: number): void {
    if (this.stopped || generation !== this.generation) {
      return;
    }
    this.connectionLost = true;
    this.channel = undefined;
    this.connection = undefined;
    this.consumerTag = undefined;
    this.tracked.clear();
    if (!this.reconnecting) {
      this.reconnecting = true;
      this.reconnectPromise = this.reconnect();
    }
  }

  private async reconnect(): Promise<void> {
    let attempt = 0;
    while (!this.stopped) {
      await this.dependencies.sleeper.sleep(
        backoffDelay(attempt, this.dependencies.config.reconnectBackoff),
      );
      attempt += 1;
      try {
        await this.connectOnce();
        this.reconnecting = false;
        return;
      } catch (error) {
        const cause = error instanceof Error ? error.message : String(error);
        this.dependencies.logger.outage({ cause, paused: true });
        if (error instanceof TopologyMismatchError) {
          this.reconnecting = false;
          return;
        }
      }
    }
    this.reconnecting = false;
  }

  private nackTracked(): boolean {
    const channel = this.channel;
    if (channel === undefined) {
      return false;
    }
    for (const tracked of this.tracked.values()) {
      try {
        channel.nack(tracked.delivery, true);
      } catch {
        // A dead channel is not a reason to throw out of pause, but the caller
        // must abort the pause path and let connection reset own redelivery.
        return false;
      }
    }
    this.tracked.clear();
    return true;
  }

  private async pause(
    cause: string,
    decision?: RejectionBudgetDecision,
  ): Promise<void> {
    const channel = this.channel;
    if (channel === undefined) {
      // The connection-loss path reconnects and redelivers; there is nothing
      // to cancel or return on a channel we no longer hold.
      this.paused = false;
      this.dependencies.metrics.recordPause(false);
      return;
    }

    this.paused = true;
    this.dependencies.metrics.recordPause(true);
    this.dependencies.metrics.recordDependencyOutage();
    this.dependencies.logger.outage({
      cause: decision === undefined ? cause : `${cause}:${decision.kind}`,
      paused: true,
    });

    const consumerTag = this.consumerTag;
    if (consumerTag !== undefined) {
      this.consumerTag = undefined;
      try {
        await channel.cancel(consumerTag);
      } catch {
        // The cancel cannot be trusted; force connection loss and stop here.
        await this.forceConnectionLoss();
        return;
      }
      if (this.channel === undefined) {
        // Connection loss raced the cancel; redelivery/reconnect owns the rest.
        return;
      }
    }
    if (!this.nackTracked()) {
      await this.forceConnectionLoss();
      return;
    }

    // A hard rejection-storage budget is an operator stop, not a dependency
    // probe: never auto-resubscribe or auto-resume. The operator must raise
    // the configured budget and restart the consumer. Rate limiting is
    // temporary and may resubscribe after the advertised wait.
    if (decision?.kind === 'hard_limit') {
      this.dependencies.logger.outage({
        cause: `hard-budget:${decision.limit}`,
        paused: true,
      });
      return;
    }

    if (decision?.kind === 'rate_limited') {
      await this.dependencies.sleeper.sleep(decision.waitMs);
    }

    let attempt = 0;
    while (this.paused && !this.stopped) {
      await this.dependencies.sleeper.sleep(
        backoffDelay(attempt, this.dependencies.config.probeBackoff),
      );
      attempt += 1;
      try {
        await this.dependencies.dependencyProbe();
        await this.subscribe();
        this.paused = false;
        this.dependencies.metrics.recordPause(false);
        return;
      } catch (error) {
        const failure = error instanceof Error ? error.message : String(error);
        this.dependencies.logger.outage({ cause: failure, paused: true });
      }
    }
  }

  private recordInternalFailure(
    phase: 'processing' | 'settlement',
    settlement: InternalFailureSettlement,
    delivery: ConsumerDelivery,
  ): void {
    this.dependencies.metrics.recordInternalFailure();
    this.dependencies.logger.internalFailure({
      phase,
      settlement,
      deliveryCount: delivery.deliveryCount,
      redelivered: delivery.redelivered,
    });
  }

  /**
   * Last-resort transport reset. It never settles a delivery: closing the
   * channel/connection makes the broker redeliver and advance the shared
   * delivery count. Close errors are swallowed.
   */
  private async forceConnectionLoss(): Promise<void> {
    const channel = this.channel;
    const connection = this.connection;
    if (channel !== undefined) {
      try {
        await channel.close();
      } catch {
        // The broker owns redelivery once the socket is gone.
      }
    }
    if (connection !== undefined) {
      try {
        await connection.close();
      } catch {
        // Nothing further to do; redelivery is broker-owned.
      }
    }
  }

  private async settleInternalFailure(
    delivery: ConsumerDelivery,
    generation: number,
  ): Promise<void> {
    const tracked = this.tracked.get(delivery.deliveryTag);
    if (this.generation !== generation || tracked?.delivery !== delivery) {
      // A late completion from an old channel must never settle a recycled
      // delivery tag on the new channel.
      this.recordInternalFailure('processing', 'channel_unavailable', delivery);
      return;
    }
    if (this.stopped) {
      this.recordInternalFailure('processing', 'settlement_failed', delivery);
      return;
    }
    const channel = this.channel;
    if (channel === undefined) {
      this.recordInternalFailure('processing', 'channel_unavailable', delivery);
      return;
    }
    try {
      channel.reject(delivery, true);
    } catch {
      this.recordInternalFailure('processing', 'reject_failed', delivery);
      await this.forceConnectionLoss();
      return;
    }
    this.tracked.delete(delivery.deliveryTag);
    this.recordInternalFailure('processing', 'rejected', delivery);
  }

  private enqueue(delivery: ConsumerDelivery): void {
    if (this.stopped) {
      return;
    }
    const generation = this.generation;
    this.tracked.set(delivery.deliveryTag, { delivery, generation });
    this.chain = this.chain
      .then(() => this.handleDelivery(delivery, generation))
      .catch(async () => {
        // Last-resort safety net only. It is not the dependency pause path and
        // never acknowledges, nacks or logs the raw error.
        await this.forceConnectionLoss();
      });
  }

  private async handleDelivery(
    delivery: ConsumerDelivery,
    generation: number,
  ): Promise<void> {
    this.dependencies.metrics.recordDeliveryCount(delivery.deliveryCount);
    if (delivery.redelivered && this.connectionLost) {
      this.dependencies.metrics.recordConnectionLossRedelivery();
    } else if (!delivery.redelivered) {
      this.connectionLost = false;
    }

    let outcome: IngestOutcome;
    try {
      outcome = await this.dependencies.processor.process({
        brokerUserId: delivery.userId,
        messageId: delivery.messageId,
        body: delivery.body,
      });
    } catch {
      await this.settleInternalFailure(delivery, generation);
      return;
    }

    const tracked = this.tracked.get(delivery.deliveryTag);
    if (this.generation !== generation || tracked?.delivery !== delivery) {
      return;
    }
    if (!isAcknowledgeable(outcome)) {
      await this.pause(outcome.cause, outcome.decision);
      return;
    }

    const channel = this.channel as ConsumerChannel;
    try {
      channel.ack(delivery);
      this.tracked.delete(delivery.deliveryTag);
    } catch {
      // Durable persistence already happened; force redelivery instead of
      // retrying the ack blindly. Idempotency absorbs the duplicate.
      this.recordInternalFailure('settlement', 'ack_failed', delivery);
      await this.forceConnectionLoss();
    }
  }

  async start(): Promise<void> {
    this.connectionLost = false;
    await this.connectWithRetry();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.generation += 1;
    const channel = this.channel;
    if (channel !== undefined && this.consumerTag !== undefined) {
      await channel.cancel(this.consumerTag);
      this.consumerTag = undefined;
    }
    this.nackTracked();
    if (channel !== undefined) {
      await channel.close();
    }
    if (this.connection !== undefined) {
      await this.connection.close();
    }
    this.channel = undefined;
    this.connection = undefined;
    this.dependencies.metrics.recordPause(false);
  }

  /** Whether the consumer currently holds an active subscription. */
  get subscribed(): boolean {
    return !this.stopped && this.channel !== undefined && this.consumerTag !== undefined;
  }

  /** Await the current sequential processing/reconnect work (tests/shutdown). */
  async drain(): Promise<void> {
    await this.chain;
    await this.reconnectPromise;
  }
}
