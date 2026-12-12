/**
 * Thin synthetic-producer CLI. The covered publish lifecycle lives in
 * src/producer/publisher.ts; this wrapper reads a fixture, connects only as
 * audit-producer-dev and exits non-zero on publish failure.
 */
import { config as loadEnv } from 'dotenv';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBrokerAccountUrl } from '../src/broker/credentials.js';
import { SystemSleeper } from '../src/common/clock.js';
import { createAmqplibProducerAdapter } from '../src/producer/amqplib-producer-adapter.js';
import { EventPublisher } from '../src/producer/publisher.js';

const appDir = dirname(fileURLToPath(import.meta.url));
// Operator environment: `.env.operator` wins over the repository-root runtime
// `.env`. The legacy per-app `apps/api/.env` is intentionally ignored.
loadEnv({
  path: [resolve(appDir, '../../../.env.operator'), resolve(appDir, '../../../.env')],
  quiet: true,
});

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is required for the synthetic producer`);
  }
  return value;
}

async function main(): Promise<void> {
  const producerUrl = required('AMQP_PRODUCER_URL');
  const account = parseBrokerAccountUrl(producerUrl, 'audit-producer-dev');
  const fixturePath =
    process.argv[2] ?? resolve(appDir, '../test/support/fixtures/valid-event.json');
  const body = readFileSync(fixturePath);
  const parsed = JSON.parse(body.toString('utf8')) as { eventId?: unknown };
  if (typeof parsed.eventId !== 'string') {
    throw new Error('Fixture must contain a string eventId');
  }

  const adapter = createAmqplibProducerAdapter();
  const connection = await adapter.connect(producerUrl);
  try {
    const publisher = new EventPublisher(connection.channel, new SystemSleeper(), {
      confirmTimeoutMs: 5000,
      returnGraceMs: 50,
      maxAttempts: 3,
      backoff: { initialMs: 200, maxMs: 5000 },
    });
    const result = await publisher.publish({
      exchange: process.env['RABBITMQ_EVENT_EXCHANGE'] ?? 'audit.events',
      routingKey: process.env['RABBITMQ_ROUTING_KEY'] ?? 'audit.event.v1',
      eventId: parsed.eventId,
      body,
      userId: account.username,
      contentType: 'application/json',
    });
    process.stdout.write(
      `Published eventId=${result.eventId} messageId=${result.messageId} attempts=${result.attempts}\n`,
    );
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Producer publish failed: ${message}\n`);
  process.exitCode = 1;
});
