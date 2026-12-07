import { randomUUID } from 'node:crypto';
import { backoffDelay, type BackoffPolicy, type Sleeper } from '../common/clock.js';
import type { ProducerChannel, ReturnedMessage } from './types.js';

export type PublishFailureReason =
  | 'returned'
  | 'negative-confirm'
  | 'timeout'
  | 'channel-closed';

export interface PublishEvent {
  readonly exchange: string;
  readonly routingKey: string;
  readonly eventId: string;
  readonly body: Buffer;
  readonly userId: string;
  readonly messageId?: string | undefined;
  readonly contentType?: string;
}

export interface PublisherConfig {
  readonly confirmTimeoutMs: number;
  readonly returnGraceMs: number;
  readonly maxAttempts: number;
  readonly backoff: BackoffPolicy;
}

export interface PublishedMessage {
  readonly eventId: string;
  readonly messageId: string;
  readonly body: Buffer;
  readonly attempts: number;
}

export class PublishAttemptError extends Error {
  readonly reason: PublishFailureReason;

  constructor(reason: PublishFailureReason) {
    super(`Publish attempt failed: ${reason}`);
    this.name = 'PublishAttemptError';
    this.reason = reason;
  }
}

export class PublishError extends Error {
  readonly eventId: string;
  readonly messageId: string;
  readonly attempts: number;
  readonly reason: PublishFailureReason;

  constructor(
    eventId: string,
    messageId: string,
    attempts: number,
    reason: PublishFailureReason,
  ) {
    super(`Publish failed after ${attempts} attempt(s): ${reason}`);
    this.name = 'PublishError';
    this.eventId = eventId;
    this.messageId = messageId;
    this.attempts = attempts;
    this.reason = reason;
  }
}

interface AttemptState {
  readonly messageId: string;
  confirmed: boolean;
  drained: boolean;
  returned: boolean;
  settled: boolean;
  successScheduled: boolean;
  readonly resolve: () => void;
  readonly reject: (error: PublishAttemptError) => void;
}

/**
 * Confirm/return-aware publish lifecycle. One UUID messageId is generated per
 * logical publication and the same eventId, messageId and body are reused on
 * every retry. Persistent + mandatory delivery is requested for each attempt.
 */
export class EventPublisher {
  private readonly channel: ProducerChannel;
  private readonly sleeper: Sleeper;
  private readonly config: PublisherConfig;
  private current: AttemptState | undefined;

  constructor(channel: ProducerChannel, sleeper: Sleeper, config: PublisherConfig) {
    this.channel = channel;
    this.sleeper = sleeper;
    this.config = config;

    this.channel.onReturn((message) => this.handleReturn(message));
    this.channel.onDrain(() => this.handleDrain());
    this.channel.onClose(() => this.failCurrent('channel-closed'));
  }

  private fail(state: AttemptState, reason: PublishFailureReason): void {
    if (state.settled) {
      return;
    }
    state.settled = true;
    state.reject(new PublishAttemptError(reason));
  }

  private failCurrent(reason: PublishFailureReason): void {
    if (this.current !== undefined) {
      this.fail(this.current, reason);
    }
  }

  private handleReturn(message: ReturnedMessage): void {
    const state = this.current;
    if (state === undefined || state.settled || message.messageId !== state.messageId) {
      return;
    }
    state.returned = true;
    this.fail(state, 'returned');
  }

  private handleDrain(): void {
    const state = this.current;
    if (state === undefined || state.settled) {
      return;
    }
    state.drained = true;
    if (state.confirmed) {
      this.scheduleSuccess(state);
    }
  }

  private scheduleSuccess(state: AttemptState): void {
    if (state.successScheduled) {
      return;
    }
    state.successScheduled = true;
    void this.sleeper.sleep(this.config.returnGraceMs).then(() => {
      if (state.settled) {
        return;
      }
      state.settled = true;
      state.resolve();
    });
  }

  private publishOnce(event: PublishEvent, messageId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const state: AttemptState = {
        messageId,
        confirmed: false,
        drained: false,
        returned: false,
        settled: false,
        successScheduled: false,
        resolve,
        reject,
      };
      this.current = state;

      void this.sleeper.sleep(this.config.confirmTimeoutMs).then(() => {
        this.fail(state, 'timeout');
      });

      const accepted = this.channel.publish(
        event.exchange,
        event.routingKey,
        event.body,
        {
          deliveryMode: 2,
          contentType: event.contentType ?? 'application/json',
          messageId,
          userId: event.userId,
          mandatory: true,
          persistent: true,
        },
        (error) => {
          if (state.settled) {
            return;
          }
          if (error !== undefined) {
            this.fail(state, 'negative-confirm');
            return;
          }
          state.confirmed = true;
          if (state.drained) {
            this.scheduleSuccess(state);
          }
        },
      );

      if (accepted) {
        state.drained = true;
        if (state.confirmed) {
          this.scheduleSuccess(state);
        }
      }
    });
  }

  async publish(event: PublishEvent): Promise<PublishedMessage> {
    const messageId = event.messageId ?? randomUUID();
    let lastFailure: PublishAttemptError | undefined;

    for (let attempt = 1; attempt <= this.config.maxAttempts; attempt += 1) {
      lastFailure = undefined;
      try {
        await this.publishOnce(event, messageId);
        return { eventId: event.eventId, messageId, body: event.body, attempts: attempt };
      } catch (error) {
        lastFailure = error as PublishAttemptError;
        if (attempt < this.config.maxAttempts) {
          await this.sleeper.sleep(backoffDelay(attempt - 1, this.config.backoff));
        }
      }
    }

    throw new PublishError(
      event.eventId,
      messageId,
      this.config.maxAttempts,
      (lastFailure as PublishAttemptError).reason,
    );
  }
}
