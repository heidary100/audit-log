import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { BrokerCredentials } from './credentials.js';

/** Operator-only environment keys used by the policy installer and gate. */
export const POLICY_OPERATOR_ONLY_KEYS = [
  'RABBITMQ_POLICY_MANAGEMENT_URL',
  'RABBITMQ_POLICY_MANAGER_USER',
  'RABBITMQ_POLICY_MANAGER_PASSWORD',
  'RABBITMQ_POLICY_AUDIT_FILE',
  'RABBITMQ_POLICY_MANAGED_NAME',
  'RABBITMQ_POLICY_MANAGED_PATTERN',
  'RABBITMQ_POLICY_MANAGED_PRIORITY',
  'RABBITMQ_POLICY_DELAYED_RETRY_TYPE',
  'RABBITMQ_POLICY_DELAYED_RETRY_MIN',
  'RABBITMQ_POLICY_DELAYED_RETRY_MAX',
  'RABBITMQ_POLICY_DELIVERY_LIMIT',
  'RABBITMQ_POLICY_OWNERSHIP_ALLOWLIST',
  'RABBITMQ_POLICY_APPROVED_QUEUES',
  'RABBITMQ_POLICY_APPROVAL_REFERENCE',
] as const;

export type PolicyMode = 'init' | 'existing' | 'verify';

export type PolicyApplyMode = Exclude<PolicyMode, 'verify'>;

export interface PolicyOperatorConfig {
  readonly mode: PolicyMode;
  readonly managementUrl: string;
  readonly credentials: BrokerCredentials;
  readonly vhost: string;
  readonly queue: string;
  readonly managedPolicyName: string;
  readonly managedPattern: string;
  readonly managedPriority: number;
  readonly applyTo: 'quorum_queues';
  readonly delayedRetryType: 'failed';
  readonly delayedRetryMinMs: number;
  readonly delayedRetryMaxMs: number;
  readonly deliveryLimit: number;
  readonly dlx: string;
  readonly dlqRoutingKey: string;
  readonly maxLength: number;
  readonly maxLengthBytes: number;
  readonly ownershipAllowlist: readonly string[];
  readonly approvedQueues: readonly string[];
  readonly approvalReference: string | undefined;
  readonly auditFilePath: string;
}

export interface PolicyConfigOptions {
  readonly mode: PolicyMode;
  readonly repositoryRoot: string;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') {
    throw new Error(`${key} is required for operator broker policy management`);
  }
  return value;
}

function optional(env: NodeJS.ProcessEnv, key: string, defaultValue: string): string {
  const value = env[key];
  return value === undefined || value === '' ? defaultValue : value;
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

function commaList(env: NodeJS.ProcessEnv, key: string): string[] {
  const raw = env[key];
  if (raw === undefined || raw === '') {
    return [];
  }
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
}

function managementUrl(env: NodeJS.ProcessEnv): string {
  const raw = required(env, 'RABBITMQ_POLICY_MANAGEMENT_URL');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('RABBITMQ_POLICY_MANAGEMENT_URL must be a valid HTTP or HTTPS URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('RABBITMQ_POLICY_MANAGEMENT_URL must be an HTTP or HTTPS URL');
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error(
      'RABBITMQ_POLICY_MANAGEMENT_URL must not contain credentials; provide the dedicated username and password separately',
    );
  }
  if (url.search !== '' || url.hash !== '') {
    throw new Error(
      'RABBITMQ_POLICY_MANAGEMENT_URL must not contain a query string or fragment',
    );
  }
  return raw.replace(/\/+$/, '');
}

function safeRealpath(value: string): string {
  try {
    return realpathSync(value);
  } catch {
    return resolve(value);
  }
}

function auditFilePath(env: NodeJS.ProcessEnv, repositoryRoot: string): string {
  const raw = required(env, 'RABBITMQ_POLICY_AUDIT_FILE');
  const absolute = isAbsolute(raw) ? raw : resolve(repositoryRoot, raw);
  const resolved = join(safeRealpath(dirname(absolute)), basename(absolute));
  const repository = safeRealpath(repositoryRoot);
  const rel = relative(repository, resolved);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error('RABBITMQ_POLICY_AUDIT_FILE must point outside the repository');
  }
  return resolved;
}

function urlCredentials(raw: string | undefined): BrokerCredentials | undefined {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  try {
    const url = new URL(raw);
    if (url.protocol !== 'amqp:' && url.protocol !== 'amqps:') {
      return undefined;
    }
    return {
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
  } catch {
    return undefined;
  }
}

function credentials(env: NodeJS.ProcessEnv): BrokerCredentials {
  const username = required(env, 'RABBITMQ_POLICY_MANAGER_USER');
  const password = required(env, 'RABBITMQ_POLICY_MANAGER_PASSWORD');
  if (env['RABBITMQ_DEFAULT_USER'] === username) {
    throw new Error(
      'RABBITMQ_POLICY_MANAGER_USER must be a dedicated account, not the broker administrator',
    );
  }
  if (env['RABBITMQ_DEFAULT_PASS'] === password) {
    throw new Error(
      'RABBITMQ_POLICY_MANAGER_PASSWORD must be a dedicated secret, not the broker administrator password',
    );
  }
  const reused = [
    ['AMQP_BOOTSTRAP_URL', urlCredentials(env['AMQP_BOOTSTRAP_URL'])],
    ['AMQP_PRODUCER_URL', urlCredentials(env['AMQP_PRODUCER_URL'])],
    ['AMQP_CONSUMER_URL', urlCredentials(env['AMQP_CONSUMER_URL'])],
  ] as const;
  for (const [key, account] of reused) {
    if (account?.username === username) {
      throw new Error(`RABBITMQ_POLICY_MANAGER_USER must be a dedicated account, not ${key}`);
    }
    if (account?.password === password) {
      throw new Error(`RABBITMQ_POLICY_MANAGER_PASSWORD must be a dedicated secret, not ${key}`);
    }
  }
  return { username, password };
}

/**
 * Build the operator-only policy-management configuration. Only the operator
 * script and the startup gate load these values; the API and consumer runtime
 * strip them. Errors name keys, never credential values.
 */
export function buildPolicyOperatorConfig(
  env: NodeJS.ProcessEnv,
  options: PolicyConfigOptions,
): PolicyOperatorConfig {
  const delayedRetryType = optional(
    env,
    'RABBITMQ_POLICY_DELAYED_RETRY_TYPE',
    'failed',
  );
  if (delayedRetryType !== 'failed') {
    throw new Error('RABBITMQ_POLICY_DELAYED_RETRY_TYPE must be exactly failed');
  }

  const delayedRetryMinMs = integer(env, 'RABBITMQ_POLICY_DELAYED_RETRY_MIN', 1000, 1);
  const delayedRetryMaxMs = integer(env, 'RABBITMQ_POLICY_DELAYED_RETRY_MAX', 30000, 1);
  if (delayedRetryMaxMs < delayedRetryMinMs) {
    throw new Error(
      'RABBITMQ_POLICY_DELAYED_RETRY_MAX must be greater than or equal to RABBITMQ_POLICY_DELAYED_RETRY_MIN',
    );
  }

  const deliveryLimit = integer(env, 'RABBITMQ_POLICY_DELIVERY_LIMIT', 20, 1);
  if (deliveryLimit !== 20) {
    throw new Error('RABBITMQ_POLICY_DELIVERY_LIMIT must be exactly 20');
  }

  const approvalReference = env['RABBITMQ_POLICY_APPROVAL_REFERENCE'];
  if (options.mode === 'existing' && (approvalReference === undefined || approvalReference === '')) {
    throw new Error(
      'RABBITMQ_POLICY_APPROVAL_REFERENCE is required for existing-broker policy application',
    );
  }

  return {
    mode: options.mode,
    managementUrl: managementUrl(env),
    credentials: credentials(env),
    vhost: optional(env, 'RABBITMQ_VHOST', '/'),
    queue: optional(env, 'RABBITMQ_EVENT_QUEUE', 'audit.events.ingest'),
    managedPolicyName: optional(
      env,
      'RABBITMQ_POLICY_MANAGED_NAME',
      'audit.events.ingest.delayed-retry',
    ),
    managedPattern: optional(
      env,
      'RABBITMQ_POLICY_MANAGED_PATTERN',
      '^audit\\.events\\.ingest$',
    ),
    managedPriority: integer(env, 'RABBITMQ_POLICY_MANAGED_PRIORITY', 10, 0),
    applyTo: 'quorum_queues',
    delayedRetryType,
    delayedRetryMinMs,
    delayedRetryMaxMs,
    deliveryLimit,
    dlx: optional(env, 'RABBITMQ_DLX', 'audit.events.dlx'),
    dlqRoutingKey: optional(env, 'RABBITMQ_DLQ_ROUTING_KEY', 'audit.event.v1.dlq'),
    maxLength: integer(env, 'RABBITMQ_MAX_LENGTH', 100_000, 1),
    maxLengthBytes: integer(env, 'RABBITMQ_MAX_LENGTH_BYTES', 104_857_600, 1),
    ownershipAllowlist: commaList(env, 'RABBITMQ_POLICY_OWNERSHIP_ALLOWLIST'),
    approvedQueues: commaList(env, 'RABBITMQ_POLICY_APPROVED_QUEUES'),
    approvalReference:
      approvalReference === undefined || approvalReference === '' ? undefined : approvalReference,
    auditFilePath: auditFilePath(env, options.repositoryRoot),
  };
}
