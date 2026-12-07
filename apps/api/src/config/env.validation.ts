/**
 * Validated runtime environment. ConfigModule runs this against the merged
 * process environment + repository-root .env at bootstrap; a failing variable
 * prevents startup (fail closed, no silent production defaults).
 *
 * Operator/test credentials are deliberately NOT part of this schema. They
 * live in a separate operator environment and are never read by the consumer.
 */

export const NODE_ENVS = ['development', 'test', 'production'] as const;

export type NodeEnv = (typeof NODE_ENVS)[number];

/**
 * Credentials and deployment inputs that must never be read by the runtime.
 * Exported so the startup guard/test can prove the runtime environment schema
 * does not expose them.
 */
export const RUNTIME_OPERATOR_ONLY_KEYS = [
  'POSTGRES_USER',
  'POSTGRES_PASSWORD',
  'POSTGRES_DB',
  'RABBITMQ_DEFAULT_USER',
  'RABBITMQ_DEFAULT_PASS',
  'AMQP_BOOTSTRAP_URL',
  'RABBITMQ_MANAGEMENT_URL',
  'AMQP_PRODUCER_URL',
  'DATABASE_MIGRATION_URL',
  'DATABASE_BOOTSTRAP_URL',
] as const;

export const RUNTIME_DATABASE_USER = 'audit_app';
export const RUNTIME_AMQP_CONSUMER_USER = 'audit-consumer-dev';
export const MAX_EVENT_PAYLOAD_BYTES_LIMIT = 65_536;
export const MAX_EVENT_JSON_DEPTH_LIMIT = 32;
export const RABBITMQ_MAX_MESSAGE_SIZE = 1_048_576;

export interface AppEnv {
  PORT: number;
  NODE_ENV: NodeEnv;
  DATABASE_URL: string;

  AMQP_CONSUMER_URL: string;
  AMQP_PREFETCH: number;
  AMQP_RECONNECT_INITIAL_MS: number;
  AMQP_RECONNECT_MAX_MS: number;

  RABBITMQ_EVENT_EXCHANGE: string;
  RABBITMQ_EVENT_QUEUE: string;
  RABBITMQ_ROUTING_KEY: string;
  RABBITMQ_DLX: string;
  RABBITMQ_DLQ: string;
  RABBITMQ_DELIVERY_LIMIT: number;
  RABBITMQ_QUORUM_GROUP_SIZE: number;
  RABBITMQ_MAX_LENGTH: number;
  RABBITMQ_MAX_LENGTH_BYTES: number;
  RABBITMQ_MAX_MESSAGE_SIZE: number;

  PRODUCER_REGISTRY_FILE: string;
  EVENT_SCHEMA_PATH: string;

  MAX_EVENT_PAYLOAD_BYTES: number;
  MAX_EVENT_JSON_DEPTH: number;

  INGEST_TRANSIENT_MAX_ATTEMPTS: number;
  INGEST_TRANSIENT_BACKOFF_MS: number[];
  INGEST_PROBE_INITIAL_MS: number;
  INGEST_PROBE_MAX_MS: number;

  REJECTION_STORE_MAX_ROWS: number;
  REJECTION_STORE_MAX_BYTES: number;
  REJECTION_STORE_WRITE_RATE_PER_SECOND: number;
  REJECTION_STORE_ALERT_RATIO: number;
  REJECTION_STORE_RESEED_INTERVAL_SECONDS: number;

  DB_BOOTSTRAP_CREATEDB: boolean;
}

interface IntegerOptions {
  readonly min: number;
  readonly max?: number;
  readonly defaultValue?: number;
}

/**
 * Remove operator/test-only credentials from both the merged configuration
 * object and the runtime process environment. They must never be readable by
 * the consumer, even though ConfigModule loads a shared .env file.
 */
function stripOperatorCredentials(config: Record<string, unknown>): void {
  for (const key of RUNTIME_OPERATOR_ONLY_KEYS) {
    delete config[key];
    delete process.env[key];
  }
}

function requireString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Invalid environment: ${key} must be a non-empty string`);
  }
  return value;
}

function optionalString(
  config: Record<string, unknown>,
  key: string,
  defaultValue: string,
): string {
  const value = config[key];
  if (value === undefined) {
    return defaultValue;
  }
  return requireString(config, key);
}

function parseInteger(
  config: Record<string, unknown>,
  key: string,
  options: IntegerOptions,
): number {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    if (options.defaultValue !== undefined) {
      return options.defaultValue;
    }
    throw new Error(`Invalid environment: ${key} is required`);
  }

  const value = Number(raw);
  const belowMinimum = value < options.min;
  const aboveMaximum = options.max !== undefined && value > options.max;
  if (!Number.isInteger(value) || belowMinimum || aboveMaximum) {
    const range =
      options.max === undefined
        ? `an integer >= ${options.min}`
        : `an integer between ${options.min} and ${options.max}`;
    throw new Error(`Invalid environment: ${key} must be ${range} (got ${String(raw)})`);
  }
  return value;
}

function parseIntegerList(
  config: Record<string, unknown>,
  key: string,
  defaultValue: readonly number[],
): number[] {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    return [...defaultValue];
  }

  const parts = String(raw)
    .split(',')
    .map((part) => part.trim());
  if (parts.some((part) => part === '')) {
    throw new Error(`Invalid environment: ${key} must be a comma-separated list of integers`);
  }

  const values = parts.map((part) => Number(part));
  if (values.some((value) => !Number.isInteger(value) || value < 0)) {
    throw new Error(`Invalid environment: ${key} must be a comma-separated list of integers`);
  }
  return values;
}

function parseBoolean(
  config: Record<string, unknown>,
  key: string,
  defaultValue: boolean,
): boolean {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  if (raw === true || raw === 'true') {
    return true;
  }
  if (raw === false || raw === 'false') {
    return false;
  }
  throw new Error(`Invalid environment: ${key} must be true or false`);
}

function parseRatio(
  config: Record<string, unknown>,
  key: string,
  defaultValue: number,
): number {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || value >= 1) {
    throw new Error(`Invalid environment: ${key} must be greater than 0 and less than 1`);
  }
  return value;
}

function parseUrlWithIdentity(
  config: Record<string, unknown>,
  key: string,
  expectedUsername: string,
  protocols: readonly string[],
): string {
  const raw = requireString(config, key);

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid environment: ${key} must be a valid URL`);
  }

  if (!protocols.includes(url.protocol)) {
    throw new Error(
      `Invalid environment: ${key} must use one of these protocols: ${protocols.join(', ')}`,
    );
  }

  if (url.username !== expectedUsername) {
    throw new Error(
      `Invalid environment: ${key} must authenticate as exactly ${expectedUsername} (got ${url.username === '' ? '<empty>' : url.username})`,
    );
  }
  return raw;
}

function assertBackoffRange(key: string, initial: number, maximum: number): void {
  if (maximum < initial) {
    throw new Error(`Invalid environment: ${key} maximum must be greater than or equal to its initial value`);
  }
}

function assertProductionGuards(env: AppEnv): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  if (env.RABBITMQ_QUORUM_GROUP_SIZE < 3 || env.RABBITMQ_QUORUM_GROUP_SIZE % 2 === 0) {
    throw new Error(
      'Invalid environment: production RABBITMQ_QUORUM_GROUP_SIZE must be an odd integer >= 3',
    );
  }

  // Queue bounds and rejection budgets have development defaults only;
  // `defaultWhenDevelopment` makes them required when NODE_ENV=production.

  if (env.DB_BOOTSTRAP_CREATEDB) {
    throw new Error(
      'Invalid environment: development CREATEDB bootstrap privilege is refused when NODE_ENV=production',
    );
  }

  // M2 has no production producer-identity/broker-account mechanism (T1).
  // The runtime identity is always the development consumer account, so a
  // production start always fails closed here rather than claiming T1.
  throw new Error(
    'Invalid environment: the development broker account audit-consumer-dev is not permitted when NODE_ENV=production; production producer identity (T1) is not implemented',
  );
}

function defaultWhenDevelopment(
  nodeEnv: NodeEnv,
  value: number,
): IntegerOptions {
  return nodeEnv === 'production' ? { min: 1 } : { min: 1, defaultValue: value };
}

export function validateEnv(config: Record<string, unknown>): AppEnv {
  stripOperatorCredentials(config);

  const portRaw = config['PORT'];
  const port = portRaw === undefined || portRaw === '' ? 3100 : Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid environment: PORT must be an integer between 1 and 65535 (got ${String(portRaw)})`,
    );
  }

  const nodeEnvRaw = config['NODE_ENV'];
  let nodeEnv: NodeEnv;
  if (nodeEnvRaw === undefined || nodeEnvRaw === '') {
    nodeEnv = 'development';
  } else if (typeof nodeEnvRaw === 'string' && isNodeEnv(nodeEnvRaw)) {
    nodeEnv = nodeEnvRaw;
  } else {
    throw new Error(
      `Invalid environment: NODE_ENV must be one of ${NODE_ENVS.join(', ')} (got ${String(nodeEnvRaw)})`,
    );
  }

  const maxMessageSize = parseInteger(config, 'RABBITMQ_MAX_MESSAGE_SIZE', { min: 1 });
  if (maxMessageSize !== RABBITMQ_MAX_MESSAGE_SIZE) {
    throw new Error(
      `Invalid environment: RABBITMQ_MAX_MESSAGE_SIZE must be exactly ${RABBITMQ_MAX_MESSAGE_SIZE} (got ${maxMessageSize})`,
    );
  }

  const env: AppEnv = {
    PORT: port,
    NODE_ENV: nodeEnv,

    DATABASE_URL: parseUrlWithIdentity(
      config,
      'DATABASE_URL',
      RUNTIME_DATABASE_USER,
      ['postgresql:', 'postgres:'],
    ),

    AMQP_CONSUMER_URL: parseUrlWithIdentity(
      config,
      'AMQP_CONSUMER_URL',
      RUNTIME_AMQP_CONSUMER_USER,
      ['amqp:', 'amqps:'],
    ),
    AMQP_PREFETCH: parseInteger(config, 'AMQP_PREFETCH', { min: 1, defaultValue: 10 }),
    AMQP_RECONNECT_INITIAL_MS: parseInteger(config, 'AMQP_RECONNECT_INITIAL_MS', {
      min: 1,
      defaultValue: 1_000,
    }),
    AMQP_RECONNECT_MAX_MS: parseInteger(config, 'AMQP_RECONNECT_MAX_MS', {
      min: 1,
      defaultValue: 30_000,
    }),

    RABBITMQ_EVENT_EXCHANGE: optionalString(
      config,
      'RABBITMQ_EVENT_EXCHANGE',
      'audit.events',
    ),
    RABBITMQ_EVENT_QUEUE: optionalString(config, 'RABBITMQ_EVENT_QUEUE', 'audit.events.ingest'),
    RABBITMQ_ROUTING_KEY: optionalString(config, 'RABBITMQ_ROUTING_KEY', 'audit.event.v1'),
    RABBITMQ_DLX: optionalString(config, 'RABBITMQ_DLX', 'audit.events.dlx'),
    RABBITMQ_DLQ: optionalString(config, 'RABBITMQ_DLQ', 'audit.events.dlq'),
    RABBITMQ_DELIVERY_LIMIT: parseInteger(config, 'RABBITMQ_DELIVERY_LIMIT', {
      min: 1,
      defaultValue: 20,
    }),
    RABBITMQ_QUORUM_GROUP_SIZE: parseInteger(config, 'RABBITMQ_QUORUM_GROUP_SIZE', {
      min: 1,
      defaultValue: 1,
    }),
    RABBITMQ_MAX_LENGTH: parseInteger(
      config,
      'RABBITMQ_MAX_LENGTH',
      defaultWhenDevelopment(nodeEnv, 100_000),
    ),
    RABBITMQ_MAX_LENGTH_BYTES: parseInteger(
      config,
      'RABBITMQ_MAX_LENGTH_BYTES',
      defaultWhenDevelopment(nodeEnv, 104_857_600),
    ),
    RABBITMQ_MAX_MESSAGE_SIZE: maxMessageSize,

    PRODUCER_REGISTRY_FILE: optionalString(
      config,
      'PRODUCER_REGISTRY_FILE',
      'config/producer-registry.example.json',
    ),
    EVENT_SCHEMA_PATH: optionalString(
      config,
      'EVENT_SCHEMA_PATH',
      'docs/schemas/event.v1.schema.json',
    ),

    MAX_EVENT_PAYLOAD_BYTES: parseInteger(config, 'MAX_EVENT_PAYLOAD_BYTES', {
      min: 1,
      max: MAX_EVENT_PAYLOAD_BYTES_LIMIT,
      defaultValue: MAX_EVENT_PAYLOAD_BYTES_LIMIT,
    }),
    MAX_EVENT_JSON_DEPTH: parseInteger(config, 'MAX_EVENT_JSON_DEPTH', {
      min: 1,
      max: MAX_EVENT_JSON_DEPTH_LIMIT,
      defaultValue: MAX_EVENT_JSON_DEPTH_LIMIT,
    }),

    INGEST_TRANSIENT_MAX_ATTEMPTS: parseInteger(config, 'INGEST_TRANSIENT_MAX_ATTEMPTS', {
      min: 1,
      defaultValue: 3,
    }),
    INGEST_TRANSIENT_BACKOFF_MS: parseIntegerList(config, 'INGEST_TRANSIENT_BACKOFF_MS', [
      200, 1_000, 5_000,
    ]),
    INGEST_PROBE_INITIAL_MS: parseInteger(config, 'INGEST_PROBE_INITIAL_MS', {
      min: 1,
      defaultValue: 1_000,
    }),
    INGEST_PROBE_MAX_MS: parseInteger(config, 'INGEST_PROBE_MAX_MS', {
      min: 1,
      defaultValue: 30_000,
    }),

    REJECTION_STORE_MAX_ROWS: parseInteger(
      config,
      'REJECTION_STORE_MAX_ROWS',
      defaultWhenDevelopment(nodeEnv, 1_000),
    ),
    REJECTION_STORE_MAX_BYTES: parseInteger(
      config,
      'REJECTION_STORE_MAX_BYTES',
      defaultWhenDevelopment(nodeEnv, 67_108_864),
    ),
    REJECTION_STORE_WRITE_RATE_PER_SECOND: parseInteger(
      config,
      'REJECTION_STORE_WRITE_RATE_PER_SECOND',
      defaultWhenDevelopment(nodeEnv, 20),
    ),
    REJECTION_STORE_ALERT_RATIO: parseRatio(config, 'REJECTION_STORE_ALERT_RATIO', 0.8),
    REJECTION_STORE_RESEED_INTERVAL_SECONDS: parseInteger(
      config,
      'REJECTION_STORE_RESEED_INTERVAL_SECONDS',
      { min: 1, defaultValue: 60 },
    ),

    DB_BOOTSTRAP_CREATEDB: parseBoolean(config, 'DB_BOOTSTRAP_CREATEDB', false),
  };

  assertBackoffRange(
    'AMQP_RECONNECT',
    env.AMQP_RECONNECT_INITIAL_MS,
    env.AMQP_RECONNECT_MAX_MS,
  );
  assertBackoffRange('INGEST_PROBE', env.INGEST_PROBE_INITIAL_MS, env.INGEST_PROBE_MAX_MS);
  assertProductionGuards(env);

  return env;
}

function isNodeEnv(value: string): value is NodeEnv {
  return (NODE_ENVS as readonly string[]).includes(value);
}
