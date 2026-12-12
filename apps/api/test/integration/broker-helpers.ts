import { connect, type Channel, type ChannelModel, type ConfirmChannel } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { buildBrokerOperatorConfig } from '../../src/broker/config.js';
import { HttpManagementClient, type ManagementClient } from '../../src/broker/management-client.js';
import { integrationEnabled } from './helpers.js';
import { projectAmqpUrl } from './isolation.js';

export function brokerConfig() {
  return buildBrokerOperatorConfig(process.env);
}

export function adminManagement(): ManagementClient {
  const operator = brokerConfig();
  return new HttpManagementClient(
    operator.managementUrl,
    operator.adminCredentials.username,
    operator.adminCredentials.password,
  );
}

export function bootstrapManagement(): ManagementClient {
  const operator = brokerConfig();
  return new HttpManagementClient(
    operator.managementUrl,
    operator.config.bootstrapAccount.username,
    operator.config.bootstrapAccount.password,
  );
}

export function producerUrl(): string {
  const raw = process.env['AMQP_PRODUCER_URL'];
  const guarded = projectAmqpUrl(raw);
  if (guarded === undefined) {
    throw new Error('AMQP_PRODUCER_URL must point at the project RabbitMQ');
  }
  return guarded;
}

export function adminAmqpUrl(): string {
  const operator = brokerConfig();
  // Derive the AMQP host/port from the configured bootstrap URL so the same
  // helper works against the host stack (127.0.0.1:5672) and the explicitly
  // gated isolated `audit-m5-it` stack (rabbitmq:5672 or 127.0.0.1:5673).
  const bootstrap = new URL(
    process.env['AMQP_BOOTSTRAP_URL'] ?? 'amqp://audit-bootstrap:p@127.0.0.1:5672',
  );
  const port = bootstrap.port === '' ? '5672' : bootstrap.port;
  return `amqp://${encodeURIComponent(operator.adminCredentials.username)}:${encodeURIComponent(
    operator.adminCredentials.password,
  )}@${bootstrap.hostname}:${port}`;
}

export function consumerAmqpUrl(): string {
  const guarded = projectAmqpUrl(process.env['AMQP_CONSUMER_URL']);
  if (guarded === undefined) {
    throw new Error('AMQP_CONSUMER_URL must point at the project RabbitMQ');
  }
  return guarded;
}

export function uniqueName(prefix: string): string {
  return `${prefix}.${randomUUID().replace(/-/g, '')}`;
}

export async function createTestExchange(
  client: ManagementClient,
  name: string,
  type: string,
): Promise<void> {
  await client.put(`/api/exchanges/%2F/${encodeURIComponent(name)}`, {
    type,
    durable: true,
    auto_delete: false,
    internal: false,
    arguments: {},
  });
}

export async function createTestQueue(
  client: ManagementClient,
  name: string,
  arguments_: Record<string, unknown>,
): Promise<void> {
  await client.put(`/api/queues/%2F/${encodeURIComponent(name)}`, {
    durable: true,
    auto_delete: false,
    arguments: arguments_,
  });
}

export async function deleteQueue(client: ManagementClient, name: string): Promise<void> {
  await client.delete(`/api/queues/%2F/${encodeURIComponent(name)}`);
}

export async function bindQueue(
  client: ManagementClient,
  exchange: string,
  queue: string,
  routingKey: string,
): Promise<void> {
  await client.post(
    `/api/bindings/%2F/e/${encodeURIComponent(exchange)}/q/${encodeURIComponent(queue)}`,
    { routing_key: routingKey, arguments: {} },
  );
}

export async function connectAs(url: string): Promise<{ model: ChannelModel; channel: Channel }> {
  const model = await connect(url);
  const channel = await model.createChannel();
  return { model, channel };
}

export async function connectConfirm(url: string): Promise<{ model: ChannelModel; channel: ConfirmChannel }> {
  const model = await connect(url);
  const channel = await model.createConfirmChannel();
  return { model, channel };
}

export async function waitFor<T>(
  read: () => Promise<T | undefined>,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export function expectChannelError(channel: Channel): Promise<Error> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for channel error')), 5000);
    channel.once('error', (error) => {
      clearTimeout(timer);
      resolve(error);
    });
    channel.once('close', () => {
      clearTimeout(timer);
      resolve(new Error('channel closed'));
    });
  });
}

export { integrationEnabled };
