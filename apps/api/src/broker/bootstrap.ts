import type { DeploymentEnvironment, NodeEnv } from '../config/env.validation.js';
import type { ManagementClient } from './management-client.js';

export interface BrokerAccount {
  readonly username: string;
  readonly password: string;
  readonly tags: string;
}

export interface BrokerBootstrapConfig {
  readonly nodeEnv: NodeEnv;
  readonly deploymentEnvironment?: DeploymentEnvironment | undefined;
  readonly vhost: string;
  readonly exchange: string;
  readonly queue: string;
  readonly routingKey: string;
  readonly dlx: string;
  readonly dlq: string;
  readonly dlqRoutingKey: string;
  readonly quorumGroupSize: number;
  readonly deliveryLimit: number;
  readonly maxLength: number;
  readonly maxLengthBytes: number;
  readonly bootstrapAccount: BrokerAccount;
  readonly policyManagerAccount: BrokerAccount;
  readonly producerAccount: BrokerAccount;
  readonly consumerAccount: BrokerAccount;
}

export interface BrokerBootstrapResult {
  readonly accounts: string[];
  readonly topology: string[];
}

export const PRODUCER_PERMISSIONS = {
  configure: '',
  write: '^audit\\.events$',
  read: '',
} as const;

export const CONSUMER_PERMISSIONS = {
  configure: '',
  write: '',
  read: '^audit\\.events$|^audit\\.events\\.ingest$',
} as const;

/**
 * Dedicated policy-management account. It has the `policymaker` tag only (no
 * administrator) and no vhost configure permission (`^$`). RabbitMQ's
 * `policymaker` tag grants vhost-wide policy management, so the configure regex
 * cannot narrow *which* policies the account may change; `^$` does prevent the
 * account from creating/altering/deleting queues and exchanges. The disposable
 * broker suite proves this boundary.
 */
export const POLICY_MANAGER_PERMISSIONS = {
  configure: '^$',
  write: '',
  read: '',
} as const;

const ADMIN_PERMISSIONS = { configure: '.*', write: '.*', read: '.*' } as const;

function encoded(value: string): string {
  return encodeURIComponent(value);
}

function vhostPath(config: BrokerBootstrapConfig): string {
  return encoded(config.vhost);
}

function queueArguments(config: BrokerBootstrapConfig): Record<string, unknown> {
  return {
    'x-queue-type': 'quorum',
    'x-quorum-initial-group-size': config.quorumGroupSize,
    'x-delivery-limit': config.deliveryLimit,
    'x-dead-letter-exchange': config.dlx,
    'x-dead-letter-routing-key': config.dlqRoutingKey,
    'x-dead-letter-strategy': 'at-least-once',
    'x-overflow': 'reject-publish',
    'x-max-length': config.maxLength,
    'x-max-length-bytes': config.maxLengthBytes,
  };
}

export function assertBrokerBootstrapAllowed(
  nodeEnv: NodeEnv,
  groupSize: number,
  deploymentEnvironment?: DeploymentEnvironment,
): void {
  if (nodeEnv !== 'production') {
    return;
  }
  if (deploymentEnvironment === 'development') {
    throw new Error(
      'DEPLOYMENT_ENVIRONMENT=development is refused when NODE_ENV=production',
    );
  }
  if (deploymentEnvironment === 'staging') {
    const validStaging = groupSize === 1 || (groupSize >= 3 && groupSize % 2 === 1);
    if (!validStaging) {
      throw new Error(
        'Staging quorum group size must be 1 or an odd integer >= 3',
      );
    }
    return;
  }
  if (groupSize < 3 || groupSize % 2 === 0) {
    throw new Error(
      'Production quorum group size must be an odd integer >= 3; development size 1 is not permitted',
    );
  }
}

async function putAccount(
  client: ManagementClient,
  account: BrokerAccount,
): Promise<void> {
  await client.put(`/api/users/${encoded(account.username)}`, {
    password: account.password,
    tags: account.tags,
  });
}

async function putPermissions(
  client: ManagementClient,
  config: BrokerBootstrapConfig,
  username: string,
  permissions: Record<string, string>,
): Promise<void> {
  await client.put(`/api/permissions/${vhostPath(config)}/${encoded(username)}`, permissions);
}

export interface ExchangeView {
  readonly type: string;
  readonly durable: boolean;
  readonly auto_delete: boolean;
}

export interface QueueView {
  readonly durable: boolean;
  readonly auto_delete: boolean;
  readonly arguments: Record<string, unknown>;
}

export interface BindingView {
  readonly source: string;
  readonly destination: string;
  readonly destination_type: string;
  readonly routing_key: string;
  readonly arguments?: Record<string, unknown>;
}

function assertExchange(
  exchange: string,
  view: ExchangeView | undefined,
  expectedType: string,
): void {
  if (view === undefined) {
    throw new Error(`Broker topology mismatch: exchange ${exchange} does not exist`);
  }
  if (view.type !== expectedType || view.durable !== true || view.auto_delete !== false) {
    throw new Error(`Broker topology mismatch: exchange ${exchange} has unexpected properties`);
  }
}

function assertQueue(
  queue: string,
  view: QueueView | undefined,
  expectedArguments: Record<string, unknown>,
): void {
  if (view === undefined) {
    throw new Error(`Broker topology mismatch: queue ${queue} does not exist`);
  }
  if (view.durable !== true || view.auto_delete !== false) {
    throw new Error(`Broker topology mismatch: queue ${queue} has unexpected durability`);
  }
  for (const [key, value] of Object.entries(expectedArguments)) {
    if (view.arguments[key] !== value) {
      throw new Error(
        `Broker topology mismatch: queue ${queue} argument ${key} is ${String(view.arguments[key])}, expected ${String(value)}`,
      );
    }
  }
}

function assertBinding(
  bindings: BindingView[] | undefined,
  source: string,
  destination: string,
  routingKey: string,
): void {
  if (bindings === undefined) {
    throw new Error('Broker topology mismatch: management API returned no bindings');
  }
  const binding = bindings.find(
    (candidate) =>
      candidate.source === source &&
      candidate.destination === destination &&
      candidate.destination_type === 'queue',
  );
  if (binding === undefined) {
    throw new Error(
      `Broker topology mismatch: binding ${source} -> ${destination} does not exist`,
    );
  }
  if (binding.routing_key !== routingKey) {
    throw new Error(
      `Broker topology mismatch: binding ${source} -> ${destination} routing key is ${binding.routing_key}, expected ${routingKey}`,
    );
  }
  if (Object.keys(binding.arguments ?? {}).length !== 0) {
    throw new Error(
      `Broker topology mismatch: binding ${source} -> ${destination} has unexpected arguments`,
    );
  }
}

export async function verifyBrokerTopology(
  client: ManagementClient,
  config: BrokerBootstrapConfig,
): Promise<void> {
  const exchange = await client.get<ExchangeView>(
    `/api/exchanges/${vhostPath(config)}/${encoded(config.exchange)}`,
  );
  assertExchange(config.exchange, exchange, 'topic');

  const dlx = await client.get<ExchangeView>(
    `/api/exchanges/${vhostPath(config)}/${encoded(config.dlx)}`,
  );
  assertExchange(config.dlx, dlx, 'fanout');

  const queue = await client.get<QueueView>(
    `/api/queues/${vhostPath(config)}/${encoded(config.queue)}`,
  );
  assertQueue(config.queue, queue, queueArguments(config));

  const dlq = await client.get<QueueView>(
    `/api/queues/${vhostPath(config)}/${encoded(config.dlq)}`,
  );
  assertQueue(config.dlq, dlq, {
    'x-queue-type': 'quorum',
    'x-quorum-initial-group-size': config.quorumGroupSize,
  });

  const bindings = await client.get<BindingView[]>(`/api/bindings/${vhostPath(config)}`);
  assertBinding(bindings, config.exchange, config.queue, config.routingKey);
  assertBinding(bindings, config.dlx, config.dlq, config.dlqRoutingKey);
}

/**
 * Idempotent operator-only provisioning. Creates least-privilege accounts,
 * permissions and the pre-provisioned topology; never deletes or recreates a
 * resource. A mismatched existing resource raises a clear operator error.
 */
export async function bootstrapBroker(
  adminClient: ManagementClient,
  bootstrapClient: ManagementClient,
  config: BrokerBootstrapConfig,
): Promise<BrokerBootstrapResult> {
  assertBrokerBootstrapAllowed(
    config.nodeEnv,
    config.quorumGroupSize,
    config.deploymentEnvironment,
  );

  const accounts = [
    config.bootstrapAccount,
    config.policyManagerAccount,
    config.producerAccount,
    config.consumerAccount,
  ];
  for (const account of accounts) {
    await putAccount(adminClient, account);
  }

  await putPermissions(
    adminClient,
    config,
    config.bootstrapAccount.username,
    ADMIN_PERMISSIONS,
  );
  await putPermissions(
    adminClient,
    config,
    config.policyManagerAccount.username,
    POLICY_MANAGER_PERMISSIONS,
  );
  await putPermissions(
    adminClient,
    config,
    config.producerAccount.username,
    PRODUCER_PERMISSIONS,
  );
  await putPermissions(
    adminClient,
    config,
    config.consumerAccount.username,
    CONSUMER_PERMISSIONS,
  );

  await bootstrapClient.put(
    `/api/exchanges/${vhostPath(config)}/${encoded(config.exchange)}`,
    { type: 'topic', durable: true, auto_delete: false, internal: false, arguments: {} },
  );
  await bootstrapClient.put(
    `/api/exchanges/${vhostPath(config)}/${encoded(config.dlx)}`,
    { type: 'fanout', durable: true, auto_delete: false, internal: false, arguments: {} },
  );
  await bootstrapClient.put(
    `/api/queues/${vhostPath(config)}/${encoded(config.queue)}`,
    {
      durable: true,
      auto_delete: false,
      arguments: queueArguments(config),
    },
  );
  await bootstrapClient.put(
    `/api/queues/${vhostPath(config)}/${encoded(config.dlq)}`,
    {
      durable: true,
      auto_delete: false,
      arguments: {
        'x-queue-type': 'quorum',
        'x-quorum-initial-group-size': config.quorumGroupSize,
      },
    },
  );
  await bootstrapClient.post(
    `/api/bindings/${vhostPath(config)}/e/${encoded(config.exchange)}/q/${encoded(config.queue)}`,
    { routing_key: config.routingKey, arguments: {} },
  );
  await bootstrapClient.post(
    `/api/bindings/${vhostPath(config)}/e/${encoded(config.dlx)}/q/${encoded(config.dlq)}`,
    { routing_key: config.dlqRoutingKey, arguments: {} },
  );

  await verifyBrokerTopology(adminClient, config);

  return {
    accounts: accounts.map((account) => account.username),
    topology: [config.exchange, config.queue, config.dlx, config.dlq],
  };
}
