import { describe, expect, it, vi } from 'vitest';
import type { Sleeper } from '../common/clock.js';
import { EventPublisher, type PublishEvent } from './publisher.js';
import type { ProducerChannel, ProducerPublishOptions, ReturnedMessage } from './types.js';

class ManualSleeper implements Sleeper {
  private pending: { milliseconds: number; resolve: () => void }[] = [];

  sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      this.pending.push({ milliseconds, resolve });
    });
  }

  fire(milliseconds: number): void {
    const index = this.pending.findIndex((item) => item.milliseconds === milliseconds);
    if (index === -1) {
      throw new Error(`No pending sleep for ${milliseconds}ms`);
    }
    const [item] = this.pending.splice(index, 1);
    item?.resolve();
  }
}

function fakeChannel() {
  let returnHandler: ((message: ReturnedMessage) => void) | undefined;
  let drainHandler: (() => void) | undefined;
  let closeHandler: (() => void) | undefined;
  let callback: ((error?: Error) => void) | undefined;
  let options: ProducerPublishOptions | undefined;
  let content: Buffer | undefined;
  let backpressure = false;

  const publish = vi.fn(
    (
      _exchange: string,
      _routingKey: string,
      body: Buffer,
      publishOptions: ProducerPublishOptions,
      confirm: (error?: Error) => void,
    ) => {
      content = body;
      options = publishOptions;
      callback = confirm;
      return !backpressure;
    },
  );

  const channel: ProducerChannel = {
    publish,
    onReturn: (handler) => {
      returnHandler = handler;
    },
    onDrain: (handler) => {
      drainHandler = handler;
    },
    onClose: (handler) => {
      closeHandler = handler;
    },
    close: vi.fn(async () => undefined),
  };

  return {
    channel,
    publish,
    confirm: (error?: Error) => callback?.(error),
    emitReturn: (message: ReturnedMessage) => returnHandler?.(message),
    emitDrain: () => drainHandler?.(),
    emitClose: () => closeHandler?.(),
    setBackpressure: (value: boolean) => {
      backpressure = value;
    },
    get options() {
      return options;
    },
    get content() {
      return content;
    },
  };
}

const config = {
  confirmTimeoutMs: 1000,
  returnGraceMs: 10,
  maxAttempts: 2,
  backoff: { initialMs: 20, maxMs: 100 },
};

function event(overrides: Partial<PublishEvent> = {}): PublishEvent {
  return {
    exchange: 'audit.events',
    routingKey: 'audit.event.v1',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    body: Buffer.from('{"eventId":"x"}'),
    userId: 'audit-producer-dev',
    messageId: 'message-1',
    ...overrides,
  };
}

describe('EventPublisher', () => {
  it('publishes persistently/mandatorily and resolves after confirm + return grace', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, config);
    fake.emitDrain();
    fake.emitReturn({ messageId: 'none', body: Buffer.from('none') });
    fake.emitClose();
    const resultPromise = publisher.publish(
      event({ contentType: 'application/vnd.audit+json' }),
    );

    expect(fake.options).toMatchObject({
      deliveryMode: 2,
      contentType: 'application/vnd.audit+json',
      messageId: 'message-1',
      userId: 'audit-producer-dev',
      mandatory: true,
      persistent: true,
    });
    fake.confirm();
    fake.confirm();
    sleeper.fire(10);
    await expect(resultPromise).resolves.toMatchObject({
      eventId: event().eventId,
      messageId: 'message-1',
      attempts: 1,
    });
    fake.emitDrain();
    fake.emitClose();
  });

  it('generates one UUID messageId when none is supplied', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, config);
    const resultPromise = publisher.publish(event({ messageId: undefined }));
    fake.confirm();
    sleeper.fire(10);
    const result = await resultPromise;
    expect(result.messageId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(fake.options?.messageId).toBe(result.messageId);
  });

  it('treats a return as a failure and retries with the same IDs/body', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, config);
    const resultPromise = publisher.publish(event());
    const firstOptions = fake.options;
    const firstBody = fake.content;

    fake.emitReturn({ messageId: 'message-1', body: Buffer.from('returned') });
    fake.confirm();
    await new Promise((resolve) => setImmediate(resolve));
    // Advance the retry sleep; attempt two succeeds.
    sleeper.fire(20);
    await new Promise((resolve) => setImmediate(resolve));
    fake.confirm();
    sleeper.fire(10);

    await expect(resultPromise).resolves.toMatchObject({ attempts: 2 });
    expect(fake.options?.messageId).toBe(firstOptions?.messageId);
    expect(fake.options?.userId).toBe(firstOptions?.userId);
    expect(fake.content).toEqual(firstBody);
  });

  it('fails a return received after a positive confirm', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    fake.confirm();
    fake.emitReturn({ messageId: 'message-1', body: Buffer.from('returned') });
    await expect(resultPromise).rejects.toMatchObject({ reason: 'returned' });
  });

  it('fails on a negative confirm', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    fake.confirm(new Error('nack'));
    await expect(resultPromise).rejects.toMatchObject({ reason: 'negative-confirm' });
    sleeper.fire(1000);
    fake.emitDrain();
    fake.emitClose();
  });

  it('ignores a success grace that resolves after a timeout settled the attempt', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    fake.confirm();
    sleeper.fire(1000);
    await expect(resultPromise).rejects.toMatchObject({ reason: 'timeout' });
    sleeper.fire(10);
  });

  it('fails on confirm timeout', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    sleeper.fire(1000);
    await expect(resultPromise).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('fails on channel close', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    fake.emitClose();
    await expect(resultPromise).rejects.toMatchObject({ reason: 'channel-closed' });
  });

  it('waits for drain after publish backpressure before resolving', async () => {
    const fake = fakeChannel();
    fake.setBackpressure(true);
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    fake.emitDrain();
    fake.confirm();
    sleeper.fire(10);
    await expect(resultPromise).resolves.toMatchObject({ attempts: 1 });
  });

  it('schedules success when drain arrives after the confirm', async () => {
    const fake = fakeChannel();
    fake.setBackpressure(true);
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    fake.confirm();
    fake.emitDrain();
    sleeper.fire(10);
    await expect(resultPromise).resolves.toMatchObject({ attempts: 1 });
  });

  it('times out when backpressure never drains, then retries', async () => {
    const fake = fakeChannel();
    fake.publish
      .mockImplementationOnce((_e, _r, _b, _o, callback) => {
        callback();
        return false;
      })
      .mockImplementationOnce((_e, _r, _b, _o, callback) => {
        callback();
        return true;
      });
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, config);
    const resultPromise = publisher.publish(event());

    sleeper.fire(1000);
    await new Promise((resolve) => setImmediate(resolve));
    sleeper.fire(20);
    await new Promise((resolve) => setImmediate(resolve));
    fake.confirm();
    sleeper.fire(10);
    await expect(resultPromise).resolves.toMatchObject({ attempts: 2 });
  });

  it('ignores returns for a different messageId and after settlement', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, config);
    const resultPromise = publisher.publish(event());
    fake.emitReturn({ messageId: 'other', body: Buffer.from('other') });
    fake.confirm();
    sleeper.fire(10);
    await resultPromise;
    fake.emitReturn({ messageId: 'message-1', body: Buffer.from('late') });
  });

  it('throws PublishError after exhausting attempts', async () => {
    const fake = fakeChannel();
    const sleeper = new ManualSleeper();
    const publisher = new EventPublisher(fake.channel, sleeper, {
      ...config,
      maxAttempts: 1,
    });
    const resultPromise = publisher.publish(event());
    sleeper.fire(1000);
    await expect(resultPromise).rejects.toMatchObject({
      name: 'PublishError',
      attempts: 1,
      reason: 'timeout',
    });
  });
});
