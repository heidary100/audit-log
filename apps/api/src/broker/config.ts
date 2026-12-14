import {
  DEPLOYMENT_ENVIRONMENTS,
  type DeploymentEnvironment,
  type NodeEnv,
} from '../config/env.validation.js';
import type { BrokerBootstrapConfig } from './bootstrap.js';
import { parseBrokerAccountUrl, type BrokerCredentials } from './credentials.js';

export interface BrokerOperatorConfig {
  readonly nodeEnv: NodeEnv;
  readonly managementUrl: string;
  readonly adminCredentials: BrokerCredentials;
  readonly config: BrokerBootstrapConfig;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') {
    throw new Error(`${key} is required for broker bootstrap`);
  }
  return value;
}

function integer(
  env: NodeJS.ProcessEnv,
  key: string,
  defaultValue: number,
  minimum: number,
): number {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`${key} must be an integer >= ${minimum}`);
  }
  return value;
}

function nodeEnvOf(env: NodeJS.ProcessEnv): NodeEnv {
  const value = env['NODE_ENV'];
  if (value === 'development' || value === 'test' || value === 'production') {
    return value;
  }
  throw new Error('NODE_ENV must be explicitly development, test or production');
}

function deploymentEnvOf(env: NodeJS.ProcessEnv, nodeEnv: NodeEnv): DeploymentEnvironment {
  const raw = env['DEPLOYMENT_ENVIRONMENT'];
  if (raw === undefined || raw === '') {
    if (nodeEnv === 'production') {
      throw new Error('DEPLOYMENT_ENVIRONMENT is required when NODE_ENV=production');
    }
    return 'development';
  }
  if (!(DEPLOYMENT_ENVIRONMENTS as readonly string[]).includes(raw)) {
    throw new Error(
      `DEPLOYMENT_ENVIRONMENT must be one of ${DEPLOYMENT_ENVIRONMENTS.join(', ')}`,
    );
  }
  if (nodeEnv === 'production' && raw === 'development') {
    throw new Error('DEPLOYMENT_ENVIRONMENT=development is refused when NODE_ENV=production');
  }
  return raw as DeploymentEnvironment;
}

function isDevelopmentAccountName(username: string): boolean {
  const lower = username.toLowerCase();
  return (
    lower.endsWith('-dev') ||
    lower.includes('change_me') ||
    lower.includes('local-dev') ||
    lower.includes('example.invalid')
  );
}

function brokerUsernameOf(
  env: NodeJS.ProcessEnv,
  key: 'AMQP_PRODUCER_USER' | 'AMQP_CONSUMER_USER',
  developmentDefault: string,
  nodeEnv: NodeEnv,
): string {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    if (nodeEnv === 'production') {
      throw new Error(`${key} is required when NODE_ENV=production`);
    }
    return developmentDefault;
  }
  if (nodeEnv === 'production' && isDevelopmentAccountName(raw)) {
    throw new Error(`development or placeholder ${key} is not permitted when NODE_ENV=production`);
  }
  return raw;
}

/**
 * Build the operator-only broker bootstrap configuration from the ignored
 * operator environment. Unlike the runtime validator this does not strip the
 * bootstrap/producer credentials it is about to use.
 */
export function buildBrokerOperatorConfig(env: NodeJS.ProcessEnv): BrokerOperatorConfig {
  const nodeEnv = nodeEnvOf(env);
  const deploymentEnvironment = deploymentEnvOf(env, nodeEnv);
  const adminUser = required(env, 'RABBITMQ_DEFAULT_USER');
  const adminPassword = required(env, 'RABBITMQ_DEFAULT_PASS');
  const bootstrap = parseBrokerAccountUrl(required(env, 'AMQP_BOOTSTRAP_URL'), 'audit-bootstrap');
  const expectedProducerUser = brokerUsernameOf(
    env,
    'AMQP_PRODUCER_USER',
    'audit-producer-dev',
    nodeEnv,
  );
  const expectedConsumerUser = brokerUsernameOf(
    env,
    'AMQP_CONSUMER_USER',
    'audit-consumer-dev',
    nodeEnv,
  );
  const producer = parseBrokerAccountUrl(
    required(env, 'AMQP_PRODUCER_URL'),
    expectedProducerUser,
  );
  const consumer = parseBrokerAccountUrl(
    required(env, 'AMQP_CONSUMER_URL'),
    expectedConsumerUser,
  );
  const policyManagerUser = required(env, 'RABBITMQ_POLICY_MANAGER_USER');
  const policyManagerPassword = required(env, 'RABBITMQ_POLICY_MANAGER_PASSWORD');

  const config: BrokerBootstrapConfig = {
    nodeEnv,
    deploymentEnvironment,
    vhost: env['RABBITMQ_VHOST'] ?? '/',
    exchange: env['RABBITMQ_EVENT_EXCHANGE'] ?? 'audit.events',
    queue: env['RABBITMQ_EVENT_QUEUE'] ?? 'audit.events.ingest',
    routingKey: env['RABBITMQ_ROUTING_KEY'] ?? 'audit.event.v1',
    dlx: env['RABBITMQ_DLX'] ?? 'audit.events.dlx',
    dlq: env['RABBITMQ_DLQ'] ?? 'audit.events.dlq',
    dlqRoutingKey: env['RABBITMQ_DLQ_ROUTING_KEY'] ?? 'audit.event.v1.dlq',
    quorumGroupSize: integer(env, 'RABBITMQ_QUORUM_GROUP_SIZE', 1, 1),
    deliveryLimit: integer(env, 'RABBITMQ_DELIVERY_LIMIT', 20, 1),
    maxLength: integer(env, 'RABBITMQ_MAX_LENGTH', 100_000, 1),
    maxLengthBytes: integer(env, 'RABBITMQ_MAX_LENGTH_BYTES', 104_857_600, 1),
    bootstrapAccount: { ...bootstrap, tags: 'administrator' },
    policyManagerAccount: {
      username: policyManagerUser,
      password: policyManagerPassword,
      tags: 'policymaker',
    },
    producerAccount: { ...producer, tags: '' },
    consumerAccount: { ...consumer, tags: '' },
  };

  return {
    nodeEnv,
    managementUrl: env['RABBITMQ_MANAGEMENT_URL'] ?? 'http://127.0.0.1:15672',
    adminCredentials: { username: adminUser, password: adminPassword },
    config,
  };
}
