import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import type { Channel, ChannelModel, GetMessage } from 'amqplib';
import { createAmqplibConsumerAdapter } from '../../src/amqp/amqplib-consumer-adapter.js';
import { IngestionConsumer } from '../../src/ingestion/consumer.js';
import type { IngestOutcome } from '../../src/ingestion/message-processor.js';
import type { IngestMetrics } from '../../src/metrics/ingest-metrics.js';
import { PrometheusIngestMetrics } from '../../src/metrics/ingest-metrics.js';
import type { SafeLogger } from '../../src/observability/safe-logger.js';
import { loadDisposableEnvironment, type DisposableEnvironment } from './guard.js';
import {
  bindQueue,
  connectAs,
  connectConfirm,
  createExchange,
  createIngestTopology,
  createQueue,
  management,
  publish,
  queueMessages,
  queueStats,
  rabbitmqctlQueueStats,
  rabbitmqEval,
  restartBroker,
  sleep,
  unique,
  waitFor,
  type IngestTopology,
} from './helpers.js';

const env: DisposableEnvironment = loadDisposableEnvironment();
const admin = management(env);

interface RecordedMetrics {
  readonly metrics: IngestMetrics;
  readonly counts: number[];
  internalFailures(): number;
}

function recordedMetrics(): RecordedMetrics {
  const real = new PrometheusIngestMetrics();
  const counts: number[] = [];
  let failures = 0;
  const proxy = new Proxy(real, {
    get(target, property) {
      if (property === 'recordDeliveryCount') {
        return (count: number) => {
          counts.push(count);
          target.recordDeliveryCount(count);
        };
      }
      if (property === 'recordInternalFailure') {
        return () => {
          failures += 1;
          target.recordInternalFailure();
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { metrics: proxy as IngestMetrics, counts, internalFailures: () => failures };
}

const logger: SafeLogger = {
  securityAlert: () => undefined,
  rejection: () => undefined,
  outage: () => undefined,
  internalFailure: () => undefined,
  query: () => undefined,
};

function startConsumer(
  topology: IngestTopology,
  metrics: IngestMetrics,
  process: () => Promise<IngestOutcome>,
): IngestionConsumer {
  return new IngestionConsumer({
    adapter: createAmqplibConsumerAdapter(),
    processor: { process },
    metrics,
    logger,
    clock: { now: () => Date.now() },
    sleeper: { sleep: (ms) => sleep(ms) },
    dependencyProbe: async () => undefined,
    config: {
      consumerUrl: env.amqpUrl,
      exchange: topology.exchange,
      queue: topology.queue,
      prefetch: 1,
      reconnectBackoff: { initialMs: 50, maxMs: 200 },
      probeBackoff: { initialMs: 50, maxMs: 200 },
    },
  });
}

function headerCount(message: {
  properties: { headers?: Record<string, unknown> | undefined };
}): number {
  const raw = message.properties.headers?.['x-delivery-count'];
  return typeof raw === 'number' ? raw : 1;
}

async function publishPoison(topology: IngestTopology): Promise<void> {
  await publish(
    env,
    topology.exchange,
    topology.routingKey,
    Buffer.from(JSON.stringify({ eventId: unique('event') })),
  );
}

async function publishPersistentPair(
  topology: IngestTopology,
): Promise<{ firstId: string; secondId: string }> {
  const firstId = unique('msg');
  const secondId = unique('msg');
  const { model, channel } = await connectConfirm(env.amqpUrl);
  const returns: unknown[] = [];
  channel.on('return', (message: unknown) => returns.push(message));
  try {
    for (const id of [firstId, secondId]) {
      channel.publish(
        topology.exchange,
        topology.routingKey,
        Buffer.from(JSON.stringify({ eventId: id })),
        {
          persistent: true,
          messageId: id,
          correlationId: `corr-${id}`,
          userId: env.adminUser,
        },
      );
    }
    await channel.waitForConfirms();
    await sleep(50);
  } finally {
    await model.close().catch(() => undefined);
  }
  expect(returns).toEqual([]);
  return { firstId, secondId };
}

async function rejectSourceMessages(
  topology: IngestTopology,
  count: number,
): Promise<void> {
  const { model, channel } = await connectAs(env.amqpUrl);
  try {
    for (let index = 0; index < count; index += 1) {
      const message = await waitFor(async () => {
        const candidate = await channel.get(topology.queue, { noAck: false });
        return candidate === false ? undefined : candidate;
      }, 15_000, 50);
      channel.reject(message, false);
      await sleep(100);
    }
  } finally {
    await model.close().catch(() => undefined);
  }
}

function deathReasons(message: {
  properties: { headers?: Record<string, unknown> | undefined };
}): string[] {
  const raw = message.properties.headers?.['x-death'];
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((entry) => {
    if (typeof entry === 'object' && entry !== null && 'reason' in entry) {
      return String((entry as { reason: unknown }).reason);
    }
    return '';
  });
}

async function getOne(queue: string, timeoutMs = 15_000, noAck = false): Promise<{
  model: ChannelModel;
  channel: Channel;
  message: GetMessage;
}> {
  const connection = await connectAs(env.amqpUrl);
  const message = await waitFor(async () => {
    const candidate = await connection.channel.get(queue, { noAck });
    return candidate === false ? undefined : candidate;
  }, timeoutMs, 50);
  return { model: connection.model, channel: connection.channel, message };
}

async function waitForDlqMessage(
  topology: IngestTopology,
  timeoutMs: number,
): Promise<boolean> {
  try {
    await waitFor(async () => {
      const stats = rabbitmqctlQueueStats(env, [topology.queue, topology.dlq]);
      return stats[topology.dlq]!.messages >= 1 ? true : undefined;
    }, timeoutMs, 200);
    return true;
  } catch {
    return false;
  }
}

const CHILD_CONSUMER = `
import { connect } from 'amqplib';
const connection = await connect(process.env.AMQP_URL);
const channel = await connection.createChannel();
await channel.prefetch(1);
await channel.consume(process.env.QUEUE, (message) => {
  const count = message.properties.headers?.['x-delivery-count'] ?? 1;
  process.stdout.write('GOT ' + String(count) + '\\n');
}, { noAck: false });
setInterval(() => undefined, 1000);
`;

async function killChildAfterDelivery(queue: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', CHILD_CONSUMER], {
      cwd: process.cwd(),
      env: { ...process.env, AMQP_URL: env.amqpUrl, QUEUE: queue },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Child consumer did not receive a delivery'));
    }, 20_000);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      output += chunk.toString();
      const match = /GOT (\d+)/.exec(output);
      if (match !== null) {
        settled = true;
        clearTimeout(timer);
        child.kill('SIGKILL');
        child.once('exit', () => resolve(Number(match[1])));
      }
    });
    child.stderr?.on('data', () => undefined);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function waitForQueueMessages(queue: string, expected: number): Promise<number> {
  return waitFor(async () => {
    const messages = await queueMessages(admin, queue);
    return messages === expected ? messages : undefined;
  }, 15_000, 100);
}

beforeAll(async () => {
  // Feature flags are enabled inside the disposable broker only.
  expect(env.token.startsWith('audit-disposable-')).toBe(true);
});

afterAll(() => {
  process.stdout.write(`EVIDENCE disposable-container=${env.container}\n`);
});

describe('disposable RabbitMQ settlement', () => {
  it('rejects a poison message until the shared limit dead-letters it', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 2,
      retry: { min: 50, max: 100 },
    });
    await publishPoison(topology);

    const recorded = recordedMetrics();
    let deliveries = 0;
    const consumer = startConsumer(topology, recorded.metrics, async () => {
      deliveries += 1;
      throw new Error('deterministic poison');
    });
    try {
      await consumer.start();
      await waitFor(
        async () => ((await queueMessages(admin, topology.dlq)) > 0 ? true : undefined),
        20_000,
        100,
      );
    } finally {
      await consumer.stop();
    }

    const dlq = await queueMessages(admin, topology.dlq);
    expect(recorded.internalFailures()).toBeGreaterThan(0);
    expect(recorded.counts[0]).toBe(1);
    expect(recorded.counts).toEqual([1, 1, 2]);
    expect(deliveries).toBe(3);
    expect(recorded.counts).toHaveLength(3);
    expect(dlq).toBeGreaterThan(0);
    process.stdout.write(
      `EVIDENCE poison terminal-deliveries=${deliveries} delivery-counts=${recorded.counts.join(',')} delivery-limit=2 dlq-messages=${dlq}\n`,
    );
  }, 30_000);

  it('consumes the same shared limit on connection loss without an ack', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 2 });
    await publishPoison(topology);

    const observed: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const { model, channel } = await connectAs(env.amqpUrl);
      const message = await channel.get(topology.queue, { noAck: false });
      if (message === false) {
        await model.close();
        break;
      }
      observed.push(headerCount(message));
      // Close with an unacknowledged delivery: RabbitMQ increments the shared
      // delivery count and applies the `failed` redelivery path.
      await model.close();
      await sleep(100);
    }

    await waitFor(
      async () => ((await queueMessages(admin, topology.dlq)) > 0 ? true : undefined),
      20_000,
      100,
    );
    const dlq = await queueMessages(admin, topology.dlq);
    expect(observed.length).toBeGreaterThan(0);
    expect(dlq).toBeGreaterThan(0);
    process.stdout.write(
      `EVIDENCE connection-loss delivery-counts=${observed.join(',')} delivery-limit=2 dlq-messages=${dlq}\n`,
    );
  }, 30_000);

  it('measures basic.reject delayed retry against the formula and cap', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 10,
      retry: { min: 100, max: 300 },
    });
    await publishPoison(topology);

    const { model, channel } = await connectAs(env.amqpUrl);
    const measured: {
      attempt: number;
      header: number;
      elapsed: number;
      expected: number;
    }[] = [];
    try {
      let message = await waitFor(async () => {
        const candidate = await channel.get(topology.queue, { noAck: false });
        return candidate === false ? undefined : candidate;
      }, 15_000, 20);

      for (let attempt = 1; attempt <= 4; attempt += 1) {
        const header = headerCount(message);
        const expected = Math.min(100 * attempt, 300);
        const started = Date.now();
        channel.reject(message, true);
        message = await waitFor(async () => {
          const candidate = await channel.get(topology.queue, { noAck: false });
          return candidate === false ? undefined : candidate;
        }, 15_000, 20);
        const elapsed = Date.now() - started;
        measured.push({ attempt, header, elapsed, expected });
        expect(elapsed).toBeGreaterThanOrEqual(expected - 50);
        expect(elapsed).toBeLessThanOrEqual(expected + 500);
      }
      channel.reject(message, true);
    } finally {
      await model.close().catch(() => undefined);
    }

    expect(measured.map((entry) => entry.expected)).toEqual([100, 200, 300, 300]);
    // The x-delivery-count header lags the attempt index by one on the first
    // return: attempts 1..4 observed headers 1,1,2,3 on RabbitMQ 4.4.1.
    expect(measured.map((entry) => entry.header)).toEqual([1, 1, 2, 3]);
    process.stdout.write(
      `EVIDENCE delayed-retry ${measured
        .map(
          (entry) =>
            `attempt=${entry.attempt} header=${entry.header} expected=${entry.expected} measured=${entry.elapsed}`,
        )
        .join(' ')}\n`,
    );
  }, 30_000);

  it('delays process/connection-failure redelivery and increments the attempt count', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 10,
      retry: { min: 100, max: 300 },
    });
    await publishPoison(topology);

    const first = await connectAs(env.amqpUrl);
    const firstMessage = await waitFor(async () => {
      const candidate = await first.channel.get(topology.queue, { noAck: false });
      return candidate === false ? undefined : candidate;
    }, 15_000, 20);
    const firstHeader = headerCount(firstMessage);
    const firstStarted = Date.now();
    await first.model.close(); // unacknowledged: connection failure path

    const second = await connectAs(env.amqpUrl);
    try {
      const secondMessage = await waitFor(async () => {
        const candidate = await second.channel.get(topology.queue, { noAck: false });
        return candidate === false ? undefined : candidate;
      }, 15_000, 20);
      const firstElapsed = Date.now() - firstStarted;
      const secondHeader = headerCount(secondMessage);
      expect(firstElapsed).toBeGreaterThanOrEqual(100 - 50);
      expect(firstElapsed).toBeLessThanOrEqual(100 + 500);
      expect(secondHeader).toBeGreaterThanOrEqual(firstHeader);

      const secondStarted = Date.now();
      await second.model.close(); // second unacknowledged connection failure

      const third = await connectAs(env.amqpUrl);
      try {
        const thirdMessage = await waitFor(async () => {
          const candidate = await third.channel.get(topology.queue, { noAck: false });
          return candidate === false ? undefined : candidate;
        }, 15_000, 20);
        const secondElapsed = Date.now() - secondStarted;
        const thirdHeader = headerCount(thirdMessage);
        expect(secondElapsed).toBeGreaterThanOrEqual(200 - 50);
        expect(secondElapsed).toBeLessThanOrEqual(200 + 500);
        expect(thirdHeader).toBeGreaterThan(secondHeader);
        third.channel.ack(thirdMessage);
        process.stdout.write(
          `EVIDENCE process-failure-delay attempt=1 header-before=${firstHeader} header-after=${secondHeader} expected=100 measured=${firstElapsed} attempt=2 header-before=${secondHeader} header-after=${thirdHeader} expected=200 measured=${secondElapsed}\n`,
        );
      } finally {
        await third.model.close().catch(() => undefined);
      }
    } finally {
      await second.model.close().catch(() => undefined);
    }
  }, 40_000);

  it('does not delay or advance a nack return when a failed retry policy is applied', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 10,
      retry: { min: 500, max: 1000 },
    });
    await publishPoison(topology);

    const retryPolicy = topology.retryPolicy;
    expect(retryPolicy).toBeDefined();
    // Wait until the queue reports the retry policy as effective before making
    // the timing assertion; otherwise the nack can race policy application.
    await waitFor(async () => {
      const stats = await queueStats(admin, topology.queue);
      return stats?.policy === retryPolicy ? stats : undefined;
    }, 15_000, 100);

    const { model, channel } = await connectAs(env.amqpUrl);
    try {
      const message = await waitFor(async () => {
        const candidate = await channel.get(topology.queue, { noAck: false });
        return candidate === false ? undefined : candidate;
      }, 15_000, 20);
      const header = headerCount(message);
      const started = Date.now();
      channel.nack(message, false, true);
      const redelivered = await waitFor(async () => {
        const candidate = await channel.get(topology.queue, { noAck: false });
        return candidate === false ? undefined : candidate;
      }, 10_000, 20);
      const elapsed = Date.now() - started;
      expect(elapsed).toBeLessThan(400);
      expect(headerCount(redelivered)).toBe(header);
      expect(await queueMessages(admin, topology.dlq)).toBe(0);
      channel.ack(redelivered);
      process.stdout.write(
        `EVIDENCE nack-with-failed-policy policy=${retryPolicy} header-before=${header} header-after=${headerCount(redelivered)} elapsed=${elapsed} minimum-delay=500 dlq=0\n`,
      );
    } finally {
      await model.close().catch(() => undefined);
    }
  }, 30_000);

  it('shares the delivery budget between reject and connection-loss redeliveries', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 2 });
    await publishPoison(topology);
    const headers: number[] = [];

    const first = await connectAs(env.amqpUrl);
    const firstMessage = await waitFor(async () => {
      const candidate = await first.channel.get(topology.queue, { noAck: false });
      return candidate === false ? undefined : candidate;
    }, 15_000, 20);
    headers.push(headerCount(firstMessage));
    first.channel.reject(firstMessage, true);
    await first.model.close();

    const second = await connectAs(env.amqpUrl);
    const secondMessage = await waitFor(async () => {
      const candidate = await second.channel.get(topology.queue, { noAck: false });
      return candidate === false ? undefined : candidate;
    }, 15_000, 20);
    headers.push(headerCount(secondMessage));
    await second.model.close();

    const third = await connectAs(env.amqpUrl);
    const thirdMessage = await waitFor(async () => {
      const candidate = await third.channel.get(topology.queue, { noAck: false });
      return candidate === false ? undefined : candidate;
    }, 15_000, 20);
    headers.push(headerCount(thirdMessage));
    await third.model.close();

    await waitFor(
      async () => ((await queueMessages(admin, topology.dlq)) > 0 ? true : undefined),
      20_000,
      100,
    );
    expect(headers).toEqual([1, 1, 2]);
    expect(await queueMessages(admin, topology.dlq)).toBeGreaterThan(0);
    process.stdout.write(
      `EVIDENCE shared-budget reject+close+close delivery-counts=${headers.join(',')} delivery-limit=2 dlq>0\n`,
    );
  }, 40_000);

  it('redelivers after process termination and advances the delivery count', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 10 });
    await publishPoison(topology);

    const firstHeader = await killChildAfterDelivery(topology.queue);
    const secondHeader = await killChildAfterDelivery(topology.queue);

    const { model, channel } = await connectAs(env.amqpUrl);
    try {
      const message = await waitFor(async () => {
        const candidate = await channel.get(topology.queue, { noAck: false });
        return candidate === false ? undefined : candidate;
      }, 15_000, 20);
      const finalHeader = headerCount(message);
      expect(finalHeader).toBeGreaterThan(firstHeader);
      expect(secondHeader).toBeGreaterThanOrEqual(firstHeader);
      channel.ack(message);
      process.stdout.write(
        `EVIDENCE process-termination first-header=${firstHeader} second-header=${secondHeader} final-header=${finalHeader}\n`,
      );
    } finally {
      await model.close().catch(() => undefined);
    }
  }, 60_000);

  it('does not advance the count or dead-letter on repeated dependency nacks', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 2 });
    await publishPoison(topology);

    const { model, channel } = await connectAs(env.amqpUrl);
    const counts: number[] = [];
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const message = await waitFor(async () => {
          const candidate = await channel.get(topology.queue, { noAck: false });
          return candidate === false ? undefined : candidate;
        }, 10_000, 20);
        counts.push(headerCount(message));
        channel.nack(message, false, true);
        await sleep(50);
      }
    } finally {
      await model.close().catch(() => undefined);
    }

    expect(counts.every((count) => count === 1)).toBe(true);
    await waitFor(
      async () => ((await queueMessages(admin, topology.queue)) === 1 ? true : undefined),
      10_000,
      100,
    );
    expect(await queueMessages(admin, topology.queue)).toBe(1);
    expect(await queueMessages(admin, topology.dlq)).toBe(0);
    process.stdout.write(
      `EVIDENCE dependency-nacks counts=${counts.join(',')} queue-messages=1 dlq-messages=0\n`,
    );
  }, 30_000);

  it('absorbs broker redelivery with an in-memory synthetic dedupe, not database idempotency', async () => {
    const topology = await createIngestTopology(admin, { deliveryLimit: 5 });
    const eventId = unique('event');
    await publish(
      env,
      topology.exchange,
      topology.routingKey,
      Buffer.from(JSON.stringify({ eventId })),
    );

    const committed = new Set<string>();
    const processor = async (): Promise<IngestOutcome> => {
      if (committed.has(eventId)) {
        return { class: 'duplicate' };
      }
      committed.add(eventId);
      throw new Error('after commit before ack');
    };
    const recorded = recordedMetrics();
    const consumer = startConsumer(topology, recorded.metrics, processor);
    try {
      await consumer.start();
      await waitForQueueMessages(topology.queue, 0);
    } finally {
      await consumer.stop();
    }

    expect(committed.size).toBe(1);
    expect(await queueMessages(admin, topology.dlq)).toBe(0);
    process.stdout.write(
      `EVIDENCE broker-redelivery-synthetic-dedupe in-memory=true db-backed=false queue-messages=0 dlq-messages=0\n`,
    );
  }, 30_000);

  it('retains messages in the source queue when the dead-letter target is unavailable', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 1,
      bindDlq: false,
    });
    await publishPoison(topology);
    await publishPoison(topology);

    const recorded = recordedMetrics();
    const consumer = startConsumer(topology, recorded.metrics, async () => {
      throw new Error('poison');
    });
    try {
      await consumer.start();
      await sleep(3_000);
    } finally {
      await consumer.stop();
    }

    const source = await waitFor(
      async () => {
        const messages = await queueMessages(admin, topology.queue);
        return messages >= 2 ? messages : undefined;
      },
      15_000,
      200,
    );
    const dlq = await queueMessages(admin, topology.dlq);
    expect(dlq).toBe(0);
    expect(source).toBeGreaterThanOrEqual(2);
    process.stdout.write(
      `EVIDENCE unavailable-dlx source-messages=${source} dlq-messages=${dlq} published=2\n`,
    );
  }, 40_000);

  it('recovers automatically after the classic DLQ frees capacity', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 10,
      dlqType: 'classic',
      dlqArguments: { 'x-max-length': 1, 'x-overflow': 'reject-publish' },
    });
    const { firstId, secondId } = await publishPersistentPair(topology);
    const transferAttemptedAt = Date.now();
    const transferAttemptedAtIso = new Date(transferAttemptedAt).toISOString();
    await rejectSourceMessages(topology, 2);

    const full = await waitFor(async () => {
      const stats = rabbitmqctlQueueStats(env, [topology.queue, topology.dlq]);
      return stats[topology.dlq]!.messages >= 1 && stats[topology.queue]!.messages >= 1
        ? stats
        : undefined;
    }, 20_000, 200);
    expect(full[topology.dlq]!.messages).toBe(1);
    expect(full[topology.queue]!.messages).toBeGreaterThanOrEqual(1);

    // The disposable suite explicitly configures 1000 ms instead of the
    // 180000 ms default; verify the running broker reports that value.
    const confirmTimeout = rabbitmqEval(
      env,
      'application:get_env(rabbit, dead_letter_worker_publisher_confirm_timeout).',
    );
    expect(confirmTimeout).toContain('{ok,1000}');

    const first = await getOne(topology.dlq, 15_000, true);
    const firstArrivedId = String(first.message.properties.messageId);
    expect([firstId, secondId]).toContain(firstArrivedId);
    const retainedId = firstArrivedId === firstId ? secondId : firstId;
    expect(deathReasons(first.message)).toContain('rejected');
    await first.model.close();
    const firstConsumedAt = new Date().toISOString();

    // Capacity is now free. The broker dead-letter worker retries the held
    // transfer automatically at the configured settle timeout; no broker,
    // application or manual source re-drive is used.
    const recoveryStarted = Date.now();
    const recovered = await waitForDlqMessage(topology, 10_000);
    const elapsedAfterCapacityFree = Date.now() - recoveryStarted;
    const recoveredAt = new Date().toISOString();
    // The dead-letter worker's 1000 ms settle timeout is anchored to the
    // failed transfer, not to the later capacity-free event. The total settle
    // window includes worker scheduling, queue-stat detection and test
    // scheduling overhead; the post-capacity interval is recorded separately
    // and is usually shorter than 1000 ms because the worker timer already
    // started. The 30 s total bound is a scheduling-inclusive observation
    // bound, not a timeout measurement; `{ok,1000}` remains authoritative.
    const totalElapsed = Date.now() - transferAttemptedAt;
    expect(recovered).toBe(true);
    expect(totalElapsed).toBeGreaterThanOrEqual(700);
    expect(totalElapsed).toBeLessThanOrEqual(30_000);
    expect(elapsedAfterCapacityFree).toBeGreaterThanOrEqual(0);
    expect(elapsedAfterCapacityFree).toBeLessThanOrEqual(5_000);

    const secondIds: string[] = [];
    let retainedObserved: string | undefined;
    for (let attempt = 0; attempt < 3 && retainedObserved === undefined; attempt += 1) {
      const candidate = await getOne(topology.dlq, 10_000, true);
      const candidateId = String(candidate.message.properties.messageId);
      secondIds.push(candidateId);
      expect(deathReasons(candidate.message)).toContain('rejected');
      if (candidateId === retainedId) {
        retainedObserved = candidateId;
      }
      await candidate.model.close();
    }
    expect(retainedObserved).toBe(retainedId);

    // At-least-once may duplicate a transfer; drain any remaining copies and
    // record them instead of asserting exactly-once.
    const drain = await connectAs(env.amqpUrl);
    const duplicates: string[] = [];
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const message = await drain.channel.get(topology.dlq, { noAck: true });
        if (message === false) {
          break;
        }
        duplicates.push(String(message.properties.messageId));
      }
    } finally {
      await drain.model.close().catch(() => undefined);
    }
    const after = rabbitmqctlQueueStats(env, [topology.queue, topology.dlq]);
    expect(after[topology.queue]!.messages).toBeLessThanOrEqual(1);
    expect(after[topology.dlq]!.messages).toBeLessThanOrEqual(1);
    expect(
      [...secondIds, ...duplicates].every(
        (id) => id === firstId || id === secondId,
      ),
    ).toBe(true);
    process.stdout.write(
      `EVIDENCE classic-auto-recovery first-arrived=${firstArrivedId} retained-in-source=${retainedId} confirm-timeout=${confirmTimeout} transfer-attempted-at=${transferAttemptedAtIso} first-consumed-at=${firstConsumedAt} recovered-at=${recoveredAt} settle-window-ms=${totalElapsed} after-capacity-free-ms=${elapsedAfterCapacityFree} second-ids=${secondIds.join(',')} duplicates=${duplicates.length} source-in-flight=${after[topology.queue]!.messages} dlq-in-flight=${after[topology.dlq]!.messages} x-death=rejected auto-recovered=true broker-restarted=false app-restarted=false manual-re-drive=false\n`,
    );
  }, 60_000);

  it('records quorum overflow behavior and asserts classic reject-publish backpressure', async () => {
    const publishPair = async (
      queueType: 'quorum' | 'classic',
      expectedMessages: number,
    ): Promise<{
      secondConfirmed: boolean;
      returned: string[];
      messages: number;
    }> => {
      const exchange = unique(`overflow.${queueType}.exchange`);
      const queue = unique(`overflow.${queueType}.queue`);
      await createExchange(admin, exchange, 'topic');
      await createQueue(admin, queue, {
        ...(queueType === 'quorum'
          ? { 'x-queue-type': 'quorum', 'x-quorum-initial-group-size': 1 }
          : { 'x-queue-type': 'classic' }),
        'x-max-length': 1,
        'x-overflow': 'reject-publish',
      });
      await bindQueue(admin, exchange, queue, 'full');

      const { model, channel } = await connectConfirm(env.amqpUrl);
      const returned: string[] = [];
      channel.on('return', (message: { properties?: { messageId?: unknown } }) => {
        returned.push(String(message.properties?.messageId));
      });
      const publishOne = (id: string): Promise<boolean> =>
        new Promise<boolean>((resolve) => {
          channel.publish(
            exchange,
            'full',
            Buffer.from(JSON.stringify({ eventId: id })),
            {
              persistent: true,
              messageId: id,
              userId: env.adminUser,
              mandatory: true,
            },
            (error) => resolve(error == null),
          );
        });
      try {
        const firstId = unique('msg');
        const secondId = unique('msg');
        expect(await publishOne(firstId)).toBe(true);
        await channel.waitForConfirms();
        const secondConfirmed = await publishOne(secondId);
        const messages = await waitFor(async () => {
          const stats = rabbitmqctlQueueStats(env, [queue]);
          const count = stats[queue]!.messages;
          return count >= expectedMessages ? count : undefined;
        }, 10_000, 100);
        return { secondConfirmed, returned, messages };
      } finally {
        await model.close().catch(() => undefined);
      }
    };

    // Pinned RabbitMQ 4.4.1 quorum queues confirm the second publish and retain
    // both messages here: x-max-length is a soft bound for this case, not a
    // reject-publish backpressure signal. Record that exact observed behavior.
    const quorum = await publishPair('quorum', 2);
    expect(quorum.secondConfirmed).toBe(true);
    expect(quorum.messages).toBe(2);
    expect(quorum.returned).toEqual([]);

    // A classic queue with the same arguments provides the actual
    // reject-publish backpressure signal: the second publish is not confirmed.
    const classic = await publishPair('classic', 1);
    expect(classic.secondConfirmed).toBe(false);
    expect(classic.messages).toBe(1);
    expect(classic.returned).toEqual([]);

    process.stdout.write(
      `EVIDENCE overflow-backpressure queue-type=quorum max-length=1 overflow=reject-publish first-confirmed=true second-confirmed=${quorum.secondConfirmed} returned=${quorum.returned.join(',')} messages=${quorum.messages} note=quorum-soft-bound\n`,
    );
    process.stdout.write(
      `EVIDENCE overflow-backpressure queue-type=classic max-length=1 overflow=reject-publish first-confirmed=true second-confirmed=${classic.secondConfirmed} returned=${classic.returned.length} messages=${classic.messages} note=reject-publish-nack\n`,
    );
  }, 60_000);

  it('shows a quorum DLQ max-length is a soft bound (overshoot diagnostic)', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 10,
      dlqType: 'quorum',
      dlqArguments: { 'x-max-length': 1, 'x-overflow': 'reject-publish' },
    });
    const { firstId, secondId } = await publishPersistentPair(topology);
    await rejectSourceMessages(topology, 2);

    const stats = await waitFor(async () => {
      const current = rabbitmqctlQueueStats(env, [topology.queue, topology.dlq]);
      return current[topology.dlq]!.messages >= 2 ? current : undefined;
    }, 20_000, 200);

    const { model, channel } = await connectAs(env.amqpUrl);
    const ids: string[] = [];
    const reasons: string[] = [];
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const message = await channel.get(topology.dlq, { noAck: false });
        if (message === false) {
          break;
        }
        ids.push(String(message.properties.messageId));
        reasons.push(...deathReasons(message));
        channel.ack(message);
      }
    } finally {
      await model.close().catch(() => undefined);
    }

    expect(stats[topology.dlq]!.messages).toBeGreaterThanOrEqual(2);
    expect(new Set(ids)).toEqual(new Set([firstId, secondId]));
    expect(reasons).toContain('rejected');
    process.stdout.write(
      `EVIDENCE quorum-dlq-soft-bound max-length=1 observed-messages=${stats[topology.dlq]!.messages} ids=${ids.join(',')} note=overshoot-not-a-rejecting-fixture\n`,
    );
  }, 40_000);

  it('retains the pending classic-DLQ transfer across a broker restart', async () => {
    const topology = await createIngestTopology(admin, {
      deliveryLimit: 10,
      dlqType: 'classic',
      dlqArguments: { 'x-max-length': 1, 'x-overflow': 'reject-publish' },
    });
    const { firstId, secondId } = await publishPersistentPair(topology);
    await rejectSourceMessages(topology, 2);

    await waitFor(async () => {
      const stats = rabbitmqctlQueueStats(env, [topology.queue, topology.dlq]);
      return stats[topology.dlq]!.messages >= 1 && stats[topology.queue]!.messages >= 1
        ? stats
        : undefined;
    }, 20_000, 200);

    const beforeRestartContainerId = execFileSync(
      'docker',
      ['inspect', '--format', '{{.Id}}', env.container],
      { encoding: 'utf8' },
    ).trim();
    await restartBroker(env);
    const afterRestartContainerId = execFileSync(
      'docker',
      ['inspect', '--format', '{{.Id}}', env.container],
      { encoding: 'utf8' },
    ).trim();
    expect(afterRestartContainerId).toBe(beforeRestartContainerId);
    const afterRestart = rabbitmqctlQueueStats(env, [topology.queue, topology.dlq]);
    process.stdout.write(
      `EVIDENCE restart-after-state first-queue-messages=${afterRestart[topology.queue]!.messages} dlq-messages=${afterRestart[topology.dlq]!.messages} data-dir=temp-bind\n`,
    );
    if (afterRestart[topology.dlq]!.messages === 0) {
      throw new Error(
        'Restart durability not demonstrated: the bind-mounted disposable data directory did not preserve the dead-letter state',
      );
    }
    expect(afterRestart[topology.dlq]!.messages).toBeGreaterThanOrEqual(1);
    expect(
      afterRestart[topology.dlq]!.messages + afterRestart[topology.queue]!.messages,
    ).toBeGreaterThanOrEqual(2);

    // The effective timeout is the authoritative proof after restart; elapsed
    // observations include worker scheduling and are not a direct measurement.
    const restartConfirmTimeout = rabbitmqEval(
      env,
      'application:get_env(rabbit, dead_letter_worker_publisher_confirm_timeout).',
    );
    expect(restartConfirmTimeout).toContain('{ok,1000}');
    process.stdout.write(
      `EVIDENCE restart-confirm-timeout=${restartConfirmTimeout}\n`,
    );

    // Consume the DLQ until both unique IDs arrive. Legitimate duplicates and
    // either arrival order are allowed; exactly-once is not asserted.
    const expectedIds = new Set([firstId, secondId]);
    const seen = new Set<string>();
    const observedOrder: string[] = [];
    let duplicates = 0;
    let firstConsumedAt: string | undefined;
    let recoveredAt: string | undefined;
    const recoveryStarted = Date.now();
    for (let attempt = 0; attempt < 12 && seen.size < expectedIds.size; attempt += 1) {
      const candidate = await getOne(topology.dlq, 30_000, true);
      const id = String(candidate.message.properties.messageId);
      expect(expectedIds.has(id)).toBe(true);
      expect(deathReasons(candidate.message)).toContain('rejected');
      observedOrder.push(id);
      if (seen.has(id)) {
        duplicates += 1;
      } else {
        seen.add(id);
        firstConsumedAt ??= new Date().toISOString();
        if (seen.size === expectedIds.size) {
          recoveredAt = new Date().toISOString();
        }
      }
      await candidate.model.close();
    }
    expect(seen).toEqual(expectedIds);
    const restartElapsed = Date.now() - recoveryStarted;

    // Drain any remaining copies without asserting exactly-once.
    const drain = await connectAs(env.amqpUrl);
    const drained: string[] = [];
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const message = await drain.channel.get(topology.dlq, { noAck: true });
        if (message === false) {
          break;
        }
        const id = String(message.properties.messageId);
        expect(expectedIds.has(id)).toBe(true);
        drained.push(id);
      }
    } finally {
      await drain.model.close().catch(() => undefined);
    }

    const final = rabbitmqctlQueueStats(env, [topology.queue, topology.dlq]);
    expect(final[topology.queue]!.messages).toBeLessThanOrEqual(1);
    expect(final[topology.dlq]!.messages).toBeLessThanOrEqual(1);
    process.stdout.write(
      `EVIDENCE restart-durability ids=${firstId},${secondId} observed-order=${observedOrder.join(',')} duplicates=${duplicates + drained.length} first-consumed-at=${firstConsumedAt ?? 'missing'} recovered-at=${recoveredAt ?? 'missing'} elapsed-ms=${restartElapsed} restart-confirm-timeout=${restartConfirmTimeout} container-id-unchanged=true container-id=${afterRestartContainerId} auto-recovered=${seen.size === expectedIds.size} app-restarted=false manual-re-drive=false source-in-flight=${final[topology.queue]!.messages} dlq-in-flight=${final[topology.dlq]!.messages} x-death=rejected\n`,
    );
  }, 180_000);
});
