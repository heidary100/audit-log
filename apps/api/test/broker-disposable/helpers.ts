import { connect, type Channel, type ChannelModel, type ConfirmChannel } from 'amqplib';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { HttpManagementClient, type ManagementClient } from '../../src/broker/management-client.js';
import type { DisposableEnvironment } from './guard.js';

export const VHOST_PATH = '%2F';

export interface QueueStats {
  readonly messages?: number;
  readonly messages_ready?: number;
  readonly messages_unacknowledged?: number;
  readonly policy?: string | null;
}

export interface RabbitQueueStats {
  readonly name: string;
  readonly messages: number;
  readonly messages_ready: number;
  readonly messages_unacknowledged: number;
  readonly message_bytes: number;
}

function assertDisposableContainer(env: DisposableEnvironment): void {
  const label = execFileSync(
    'docker',
    ['inspect', '--format', '{{index .Config.Labels "audit.disposable"}}', env.container],
    { encoding: 'utf8' },
  ).trim();
  if (label !== 'bounded-internal-consumer-failures') {
    throw new Error('Refusing to run rabbitmqctl against a non-disposable container');
  }
}

/**
 * Read queue counters from the broker itself via rabbitmqctl, avoiding the
 * management API's stats cache. Only the labelled disposable container is
 * accepted.
 */
export function rabbitmqctlQueueStats(
  env: DisposableEnvironment,
  queues?: readonly string[],
): Record<string, RabbitQueueStats> {
  assertDisposableContainer(env);
  const output = execFileSync(
    'docker',
    [
      'exec',
      env.container,
      'rabbitmqctl',
      'list_queues',
      '-p',
      '/',
      '--formatter',
      'json',
      'name',
      'messages',
      'messages_ready',
      'messages_unacknowledged',
      'message_bytes',
    ],
    { encoding: 'utf8' },
  );
  const start = output.indexOf('[');
  const end = output.lastIndexOf(']');
  const rows =
    start >= 0 && end >= start
      ? (JSON.parse(output.slice(start, end + 1)) as RabbitQueueStats[])
      : [];
  const map: Record<string, RabbitQueueStats> = {};
  for (const row of rows) {
    map[row.name] = row;
  }
  if (queues === undefined) {
    return map;
  }
  const selected: Record<string, RabbitQueueStats> = {};
  for (const queue of queues) {
    selected[queue] =
      map[queue] ?? {
        name: queue,
        messages: 0,
        messages_ready: 0,
        messages_unacknowledged: 0,
        message_bytes: 0,
      };
  }
  return selected;
}

/** Evaluate an Erlang expression inside the labelled disposable container. */
export function rabbitmqEval(env: DisposableEnvironment, expression: string): string {
  assertDisposableContainer(env);
  return execFileSync(
    'docker',
    ['exec', env.container, 'rabbitmqctl', 'eval', expression],
    { encoding: 'utf8', timeout: 15_000 },
  ).trim();
}

async function waitForManagement(env: DisposableEnvironment, timeoutMs = 120_000): Promise<void> {
  const authorization = `Basic ${Buffer.from(
    `${env.adminUser}:${env.adminPassword}`,
  ).toString('base64')}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(`${env.managementUrl}/api/overview`, {
        headers: { authorization },
      });
      if (response.ok) {
        return;
      }
    } catch {
      // Not ready yet.
    }
    if (Date.now() > deadline) {
      throw new Error('Disposable broker management API did not become ready after restart');
    }
    await sleep(1000);
  }
}

/** Restart only the labelled disposable container and wait for readiness. */
export async function restartBroker(
  env: DisposableEnvironment,
  timeoutMs = 120_000,
): Promise<void> {
  assertDisposableContainer(env);
  execFileSync('docker', ['restart', env.container], { encoding: 'utf8' });
  // Wait over HTTP before any `docker exec`: an immediate root exec can create
  // a root-owned Erlang cookie before the entrypoint chowns the data directory.
  await sleep(2_000);
  await waitForManagement(env, timeoutMs);
  execFileSync(
    'docker',
    ['exec', env.container, 'rabbitmqctl', 'await_startup', '--timeout', '5000'],
    { encoding: 'utf8', stdio: 'pipe', timeout: 10_000 },
  );
}

/** Restart the RabbitMQ application without recreating the container. */
export async function restartBrokerApplication(env: DisposableEnvironment): Promise<void> {
  assertDisposableContainer(env);
  execFileSync('docker', ['exec', env.container, 'rabbitmqctl', 'stop_app'], {
    encoding: 'utf8',
    timeout: 30_000,
  });
  execFileSync('docker', ['exec', env.container, 'rabbitmqctl', 'start_app'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  execFileSync(
    'docker',
    ['exec', env.container, 'rabbitmqctl', 'await_startup', '--timeout', '10000'],
    { encoding: 'utf8', timeout: 15_000 },
  );
  await waitForManagement(env, 60_000);
}

export interface PolicyView {
  readonly name: string;
  readonly pattern: string;
  readonly priority: number;
  readonly 'apply-to': string;
  readonly definition: Record<string, unknown>;
}

export function management(
  env: DisposableEnvironment,
  username: string = env.adminUser,
  password: string = env.adminPassword,
): ManagementClient {
  return new HttpManagementClient(env.managementUrl, username, password);
}

export function amqpUrlFor(
  env: DisposableEnvironment,
  username: string,
  password: string,
): string {
  const url = new URL(env.amqpUrl);
  url.username = encodeURIComponent(username);
  url.password = encodeURIComponent(password);
  return url.toString();
}

export function unique(prefix: string): string {
  return `${prefix}.${randomUUID().replace(/-/g, '')}`;
}

export function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor<T>(
  read: () => Promise<T | undefined>,
  timeoutMs = 15_000,
  intervalMs = 50,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the disposable broker condition');
    }
    await sleep(intervalMs);
  }
}

export async function createExchange(
  client: ManagementClient,
  name: string,
  type: string,
): Promise<void> {
  await client.put(`/api/exchanges/${VHOST_PATH}/${encodeURIComponent(name)}`, {
    type,
    durable: true,
    auto_delete: false,
    internal: false,
    arguments: {},
  });
}

export async function createQueue(
  client: ManagementClient,
  name: string,
  arguments_: Record<string, unknown>,
): Promise<void> {
  await client.put(`/api/queues/${VHOST_PATH}/${encodeURIComponent(name)}`, {
    durable: true,
    auto_delete: false,
    arguments: arguments_,
  });
}

export async function bindQueue(
  client: ManagementClient,
  exchange: string,
  queue: string,
  routingKey: string,
): Promise<void> {
  await client.post(
    `/api/bindings/${VHOST_PATH}/e/${encodeURIComponent(exchange)}/q/${encodeURIComponent(queue)}`,
    { routing_key: routingKey, arguments: {} },
  );
}

export async function deleteQueue(client: ManagementClient, name: string): Promise<void> {
  await client.delete(`/api/queues/${VHOST_PATH}/${encodeURIComponent(name)}`);
}

export async function createPolicy(
  client: ManagementClient,
  name: string,
  pattern: string,
  definition: Record<string, unknown>,
  priority = 10,
  applyTo = 'quorum_queues',
): Promise<void> {
  await client.put(`/api/policies/${VHOST_PATH}/${encodeURIComponent(name)}`, {
    pattern,
    definition,
    priority,
    'apply-to': applyTo,
  });
}

export async function deletePolicy(client: ManagementClient, name: string): Promise<void> {
  await client.delete(`/api/policies/${VHOST_PATH}/${encodeURIComponent(name)}`);
}

export async function createOperatorPolicy(
  client: ManagementClient,
  name: string,
  pattern: string,
  definition: Record<string, unknown>,
  priority = 10,
  applyTo = 'quorum_queues',
): Promise<void> {
  await client.put(`/api/operator-policies/${VHOST_PATH}/${encodeURIComponent(name)}`, {
    pattern,
    definition,
    priority,
    'apply-to': applyTo,
  });
}

export async function deleteOperatorPolicy(
  client: ManagementClient,
  name: string,
): Promise<void> {
  await client.delete(`/api/operator-policies/${VHOST_PATH}/${encodeURIComponent(name)}`);
}

export async function listPolicies(client: ManagementClient): Promise<PolicyView[]> {
  return (await client.get<PolicyView[]>(`/api/policies/${VHOST_PATH}`)) ?? [];
}

export async function listOperatorPolicies(client: ManagementClient): Promise<PolicyView[]> {
  return (await client.get<PolicyView[]>(`/api/operator-policies/${VHOST_PATH}`)) ?? [];
}

export async function queueStats(
  client: ManagementClient,
  queue: string,
): Promise<QueueStats | undefined> {
  return client.get<QueueStats>(
    `/api/queues/${VHOST_PATH}/${encodeURIComponent(queue)}`,
  );
}

export async function queueMessages(
  client: ManagementClient,
  queue: string,
): Promise<number> {
  const stats = await queueStats(client, queue);
  return stats?.messages ?? 0;
}

export async function createUser(
  client: ManagementClient,
  username: string,
  password: string,
  tags: string,
): Promise<void> {
  await client.put(`/api/users/${encodeURIComponent(username)}`, { password, tags });
}

export async function deleteUser(client: ManagementClient, username: string): Promise<void> {
  await client.delete(`/api/users/${encodeURIComponent(username)}`);
}

export async function setPermissions(
  client: ManagementClient,
  username: string,
  permissions: { configure: string; write: string; read: string },
): Promise<void> {
  await client.put(
    `/api/permissions/${VHOST_PATH}/${encodeURIComponent(username)}`,
    permissions,
  );
}

export async function connectAs(
  url: string,
): Promise<{ model: ChannelModel; channel: Channel }> {
  const model = await connect(url);
  const channel = await model.createChannel();
  return { model, channel };
}

export async function connectConfirm(
  url: string,
): Promise<{ model: ChannelModel; channel: ConfirmChannel }> {
  const model = await connect(url);
  const channel = await model.createConfirmChannel();
  return { model, channel };
}

export async function publish(
  env: DisposableEnvironment,
  exchange: string,
  routingKey: string,
  body: Buffer,
): Promise<void> {
  const connection = await connectConfirm(env.amqpUrl);
  try {
    await connection.channel.publish(exchange, routingKey, body, {
      persistent: true,
      userId: env.adminUser,
    });
    await connection.channel.waitForConfirms();
  } finally {
    await connection.model.close().catch(() => undefined);
  }
}

export interface IngestTopology {
  readonly exchange: string;
  readonly routingKey: string;
  readonly queue: string;
  readonly dlx: string;
  readonly dlq: string;
  readonly retryPolicy?: string;
}

export interface TopologyOptions {
  readonly deliveryLimit: number;
  readonly retry?: { min: number; max: number };
  readonly dlqArguments?: Record<string, unknown>;
  readonly bindDlq?: boolean;
  readonly dlqType?: 'quorum' | 'classic';
}

export async function createIngestTopology(
  client: ManagementClient,
  options: TopologyOptions,
): Promise<IngestTopology> {
  const exchange = unique('it.exchange');
  const routingKey = unique('it.routing');
  const queue = unique('it.queue');
  const dlx = unique('it.dlx');
  const dlq = unique('it.dlq');

  await createExchange(client, exchange, 'topic');
  await createExchange(client, dlx, 'fanout');
  const dlqType = options.dlqType ?? 'quorum';
  await createQueue(
    client,
    dlq,
    dlqType === 'classic'
      ? {
          'x-queue-type': 'classic',
          ...(options.dlqArguments ?? {}),
        }
      : {
          'x-queue-type': 'quorum',
          'x-quorum-initial-group-size': 1,
          ...(options.dlqArguments ?? {}),
        },
  );
  if (options.bindDlq !== false) {
    await bindQueue(client, dlx, dlq, 'dead');
  }
  await createQueue(client, queue, {
    'x-queue-type': 'quorum',
    'x-quorum-initial-group-size': 1,
    'x-delivery-limit': options.deliveryLimit,
    'x-dead-letter-exchange': dlx,
    'x-dead-letter-routing-key': 'dead',
    'x-dead-letter-strategy': 'at-least-once',
    'x-overflow': 'reject-publish',
    'x-max-length': 100000,
    'x-max-length-bytes': 104857600,
  });
  await bindQueue(client, exchange, queue, routingKey);

  let retryPolicy: string | undefined;
  if (options.retry !== undefined) {
    retryPolicy = unique('it.retry-policy');
    await createPolicy(
      client,
      retryPolicy,
      `^${escapePattern(queue)}$`,
      {
        'delayed-retry-type': 'failed',
        'delayed-retry-min': options.retry.min,
        'delayed-retry-max': options.retry.max,
      },
    );
  }

  return {
    exchange,
    routingKey,
    queue,
    dlx,
    dlq,
    ...(retryPolicy === undefined ? {} : { retryPolicy }),
  };
}
