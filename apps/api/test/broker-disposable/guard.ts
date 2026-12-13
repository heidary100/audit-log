import { execFileSync } from 'node:child_process';

export interface DisposableEnvironment {
  readonly token: string;
  readonly managementUrl: string;
  readonly amqpUrl: string;
  readonly container: string;
  readonly adminUser: string;
  readonly adminPassword: string;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost']);
const PERSISTENT_PORTS = new Set(['5672', '15672']);

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') {
    throw new Error(`${key} is required for the disposable RabbitMQ suite`);
  }
  return value;
}

function guardedUrl(raw: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} must be a valid URL`);
  }
  if (!LOOPBACK.has(url.hostname)) {
    throw new Error(`${label} must use a loopback host, never a shared or external broker`);
  }
  if (PERSISTENT_PORTS.has(url.port)) {
    throw new Error(`${label} must use the disposable container's dynamic port, not ${url.port}`);
  }
  return url;
}

function assertDisposableLabel(container: string): void {
  if (!container.startsWith('audit-disposable-')) {
    throw new Error('DISPOSABLE_RABBITMQ_CONTAINER must be an audit-disposable-* container');
  }
  const label = execFileSync(
    'docker',
    ['inspect', '--format', '{{index .Config.Labels "audit.disposable"}}', container],
    { encoding: 'utf8' },
  ).trim();
  if (label !== 'bounded-internal-consumer-failures') {
    throw new Error('Refusing a RabbitMQ container without the disposable test label');
  }
}

/**
 * Fail closed unless every value points at the labelled disposable container.
 * A test can therefore never silently connect to the persistent audit-* broker.
 */
export function loadDisposableEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): DisposableEnvironment {
  const token = required(env, 'DISPOSABLE_RABBITMQ_TEST');
  if (!token.startsWith('audit-disposable-')) {
    throw new Error('DISPOSABLE_RABBITMQ_TEST must carry the audit-disposable- disposable token');
  }
  const managementUrl = required(env, 'DISPOSABLE_RABBITMQ_MANAGEMENT_URL');
  const amqpUrl = required(env, 'DISPOSABLE_RABBITMQ_AMQP_URL');
  guardedUrl(managementUrl, 'DISPOSABLE_RABBITMQ_MANAGEMENT_URL');
  guardedUrl(amqpUrl, 'DISPOSABLE_RABBITMQ_AMQP_URL');
  const container = required(env, 'DISPOSABLE_RABBITMQ_CONTAINER');
  assertDisposableLabel(container);
  return {
    token,
    managementUrl,
    amqpUrl,
    container,
    adminUser: required(env, 'DISPOSABLE_RABBITMQ_ADMIN_USER'),
    adminPassword: required(env, 'DISPOSABLE_RABBITMQ_ADMIN_PASSWORD'),
  };
}
