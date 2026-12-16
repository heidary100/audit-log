/**
 * Validated runtime environment. ConfigModule runs this against the merged
 * process environment + repository-root .env at bootstrap; a failing variable
 * prevents startup (fail closed, no silent production defaults).
 *
 * Operator/test credentials are deliberately NOT part of this schema. They
 * live in a separate operator environment and are never read by the consumer.
 */

import { assertAuditReadAccessPolicy } from '../auth/audit-read-access-policy.js';
import {
  assertApiProductionGuards,
  assertConsumerProductionGuards,
  assertExplicitProductionSettings,
  CONSUMER_PRODUCTION_SECURITY_NUMERIC_KEYS,
} from '../auth/oidc-config-guards.js';
import { validateCursorKeyConfig } from './cursor-key.js';
import { assertComposeJwksConfigured } from './development-endpoint-allowlist.js';
import { assertVisibilityHorizon } from './transaction-timeout.js';

export const NODE_ENVS = ['development', 'test', 'production'] as const;

export type NodeEnv = (typeof NODE_ENVS)[number];

/**
 * Development bind hosts. Loopback is the default; the only other accepted
 * value is the container bind-all address used explicitly by Compose.
 * Hostnames, port suffixes and every other address are rejected.
 */
export const BIND_HOSTS = ['127.0.0.1', '0.0.0.0'] as const;

export type BindHost = (typeof BIND_HOSTS)[number];

export const DEFAULT_BIND_HOST: BindHost = '127.0.0.1';
export const DEFAULT_CONSUMER_METRICS_PORT = 3101;

export const KEYCLOAK_ROLE_SOURCES = ['realm', 'client'] as const;

export type KeycloakRoleSource = (typeof KEYCLOAK_ROLE_SOURCES)[number];

export const KEYCLOAK_TOKEN_TYPES = ['Bearer'] as const;

export type KeycloakTokenType = (typeof KEYCLOAK_TOKEN_TYPES)[number];

export const ALLOWED_JWT_ALGORITHMS = [
  'RS256',
  'RS384',
  'RS512',
  'PS256',
  'PS384',
  'PS512',
  'ES256',
  'ES384',
  'ES512',
] as const;

export type JwtAlgorithm = (typeof ALLOWED_JWT_ALGORITHMS)[number];

export const AUDIT_READ_SCOPES = ['global', 'scoped'] as const;

export type AuditReadScope = (typeof AUDIT_READ_SCOPES)[number];

export const DEPLOYMENT_ENVIRONMENTS = ['development', 'staging', 'production'] as const;

export type DeploymentEnvironment = (typeof DEPLOYMENT_ENVIRONMENTS)[number];

export const CURSOR_TTL_MAX_SECONDS = 86_400;

export const QUERY_RATE_LIMIT_MAX_KEYS_LIMIT = 1_000_000;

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
  'DATABASE_MIGRATION_URL',
  'DATABASE_BOOTSTRAP_URL',
  'KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME',
  'KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD',
  'KEYCLOAK_CONFIG_ADMIN_USERNAME',
  'KEYCLOAK_CONFIG_ADMIN_PASSWORD',
  'GRAFANA_ADMIN_USER',
  'GRAFANA_ADMIN_PASSWORD',
] as const;

export const RUNTIME_DATABASE_USER = 'audit_app';
const DATABASE_RUNTIME_USER_PATTERN = /^[a-z_][a-z0-9_-]{0,62}$/i;
const FORBIDDEN_DATABASE_RUNTIME_USERS = new Set([
  'postgres',
  'root',
  'admin',
  'superuser',
  'audit_migrator',
  'audit_bootstrap',
]);
export const RUNTIME_AMQP_CONSUMER_USER = 'audit-consumer-dev';
export const MAX_EVENT_PAYLOAD_BYTES_LIMIT = 65_536;
export const MAX_EVENT_JSON_DEPTH_LIMIT = 32;
export const RABBITMQ_MAX_MESSAGE_SIZE = 1_048_576;

export interface AppEnv {
  PORT: number;
  HOST: BindHost;
  NODE_ENV: NodeEnv;
  DEPLOYMENT_ENVIRONMENT: DeploymentEnvironment;
  DATABASE_RUNTIME_USER: string;
  DATABASE_URL: string;

  AMQP_CONSUMER_USER: string;
  AMQP_CONSUMER_URL: string;
  AMQP_PREFETCH: number;
  AMQP_RECONNECT_INITIAL_MS: number;
  AMQP_RECONNECT_MAX_MS: number;

  CONSUMER_METRICS_HOST: BindHost;
  CONSUMER_METRICS_PORT: number;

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

  KEYCLOAK_ISSUER_URL: string;
  KEYCLOAK_CLIENT_ID: string;
  KEYCLOAK_AUDIENCE: string;
  KEYCLOAK_ROLE_SOURCE: KeycloakRoleSource;
  KEYCLOAK_AUDIT_READ_ROLE: string;
  KEYCLOAK_TOKEN_TYPE: KeycloakTokenType;
  KEYCLOAK_JWKS_URI: string | undefined;
  KEYCLOAK_HTTP_TIMEOUT_MS: number;
  KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS: number;
  KEYCLOAK_CLOCK_TOLERANCE_SECONDS: number;
  KEYCLOAK_ALLOWED_ALGORITHMS: JwtAlgorithm[];

  AUDIT_READ_SCOPE: AuditReadScope | undefined;
  AUDIT_READ_POLICY_FILE: string | undefined;
  AUDIT_SYNTHETIC_DATA_ONLY: boolean;

  AUDIT_CURSOR_HMAC_KEY: string;
  AUDIT_CURSOR_ACTIVE_KEY_ID: string;
  AUDIT_CURSOR_PREVIOUS_HMAC_KEY: string | undefined;
  AUDIT_CURSOR_PREVIOUS_KEY_ID: string | undefined;
  AUDIT_CURSOR_TTL_SECONDS: number;

  QUERY_RATE_LIMIT_WINDOW_SECONDS: number;
  QUERY_RATE_LIMIT_MAX_REQUESTS: number;
  QUERY_RATE_LIMIT_MAX_KEYS: number;

  BATCH_STALE_AFTER_SECONDS: number;
  INGEST_VISIBILITY_LAG_SECONDS: number;
  INGEST_TRANSACTION_TIMEOUT_MS: number;
  ENABLE_HSTS: boolean;

  DB_BOOTSTRAP_CREATEDB: boolean;
}

export type CommonRuntimeEnv = Pick<
  AppEnv,
  | 'NODE_ENV'
  | 'DEPLOYMENT_ENVIRONMENT'
  | 'DATABASE_RUNTIME_USER'
  | 'DATABASE_URL'
  | 'INGEST_VISIBILITY_LAG_SECONDS'
  | 'INGEST_TRANSACTION_TIMEOUT_MS'
  | 'DB_BOOTSTRAP_CREATEDB'
>;

export type ApiEnv = Omit<
  AppEnv,
  | 'AMQP_CONSUMER_USER'
  | 'AMQP_CONSUMER_URL'
  | 'AMQP_PREFETCH'
  | 'AMQP_RECONNECT_INITIAL_MS'
  | 'AMQP_RECONNECT_MAX_MS'
  | 'CONSUMER_METRICS_HOST'
  | 'CONSUMER_METRICS_PORT'
  | 'RABBITMQ_EVENT_EXCHANGE'
  | 'RABBITMQ_EVENT_QUEUE'
  | 'RABBITMQ_ROUTING_KEY'
  | 'RABBITMQ_DLX'
  | 'RABBITMQ_DLQ'
  | 'RABBITMQ_DELIVERY_LIMIT'
  | 'RABBITMQ_QUORUM_GROUP_SIZE'
  | 'RABBITMQ_MAX_LENGTH'
  | 'RABBITMQ_MAX_LENGTH_BYTES'
  | 'RABBITMQ_MAX_MESSAGE_SIZE'
  | 'PRODUCER_REGISTRY_FILE'
  | 'EVENT_SCHEMA_PATH'
  | 'MAX_EVENT_PAYLOAD_BYTES'
  | 'MAX_EVENT_JSON_DEPTH'
  | 'INGEST_TRANSIENT_MAX_ATTEMPTS'
  | 'INGEST_TRANSIENT_BACKOFF_MS'
  | 'INGEST_PROBE_INITIAL_MS'
  | 'INGEST_PROBE_MAX_MS'
  | 'REJECTION_STORE_MAX_ROWS'
  | 'REJECTION_STORE_MAX_BYTES'
  | 'REJECTION_STORE_WRITE_RATE_PER_SECOND'
  | 'REJECTION_STORE_ALERT_RATIO'
  | 'REJECTION_STORE_RESEED_INTERVAL_SECONDS'
>;

export type ConsumerEnv = Pick<
  AppEnv,
  | 'NODE_ENV'
  | 'DEPLOYMENT_ENVIRONMENT'
  | 'DATABASE_URL'
  | 'AMQP_CONSUMER_USER'
  | 'AMQP_CONSUMER_URL'
  | 'AMQP_PREFETCH'
  | 'AMQP_RECONNECT_INITIAL_MS'
  | 'AMQP_RECONNECT_MAX_MS'
  | 'CONSUMER_METRICS_HOST'
  | 'CONSUMER_METRICS_PORT'
  | 'RABBITMQ_EVENT_EXCHANGE'
  | 'RABBITMQ_EVENT_QUEUE'
  | 'RABBITMQ_ROUTING_KEY'
  | 'RABBITMQ_DLX'
  | 'RABBITMQ_DLQ'
  | 'RABBITMQ_DELIVERY_LIMIT'
  | 'RABBITMQ_QUORUM_GROUP_SIZE'
  | 'RABBITMQ_MAX_LENGTH'
  | 'RABBITMQ_MAX_LENGTH_BYTES'
  | 'RABBITMQ_MAX_MESSAGE_SIZE'
  | 'PRODUCER_REGISTRY_FILE'
  | 'EVENT_SCHEMA_PATH'
  | 'MAX_EVENT_PAYLOAD_BYTES'
  | 'MAX_EVENT_JSON_DEPTH'
  | 'INGEST_TRANSIENT_MAX_ATTEMPTS'
  | 'INGEST_TRANSIENT_BACKOFF_MS'
  | 'INGEST_PROBE_INITIAL_MS'
  | 'INGEST_PROBE_MAX_MS'
  | 'REJECTION_STORE_MAX_ROWS'
  | 'REJECTION_STORE_MAX_BYTES'
  | 'REJECTION_STORE_WRITE_RATE_PER_SECOND'
  | 'REJECTION_STORE_ALERT_RATIO'
  | 'REJECTION_STORE_RESEED_INTERVAL_SECONDS'
  | 'INGEST_VISIBILITY_LAG_SECONDS'
  | 'INGEST_TRANSACTION_TIMEOUT_MS'
  | 'DB_BOOTSTRAP_CREATEDB'
>;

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

function optionalStringValue(
  config: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = config[key];
  if (value === undefined || value === '') {
    return undefined;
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

/**
 * Parse a bind host from the exact development allowlist. The error is
 * deliberately value-free: an arbitrary host string must not be echoed into
 * logs, and only the two approved addresses are accepted.
 */
function parseBindHost(
  config: Record<string, unknown>,
  key: string,
  defaultValue: BindHost,
): BindHost {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  if (typeof raw !== 'string' || !(BIND_HOSTS as readonly string[]).includes(raw)) {
    throw new Error(`Invalid environment: ${key} must be exactly 127.0.0.1 or 0.0.0.0`);
  }
  return raw as BindHost;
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

function stringWithDevelopmentDefault(
  config: Record<string, unknown>,
  key: string,
  nodeEnv: NodeEnv,
  developmentDefault: string,
): string {
  const value = config[key];
  if (value === undefined || value === '') {
    if (nodeEnv === 'production') {
      throw new Error(`Invalid environment: ${key} is required in production`);
    }
    return developmentDefault;
  }
  return requireString(config, key);
}

function parseEnum<T extends string>(
  config: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  nodeEnv: NodeEnv,
  developmentDefault: T,
): T {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    if (nodeEnv === 'production') {
      throw new Error(`Invalid environment: ${key} is required in production`);
    }
    return developmentDefault;
  }
  if (typeof raw !== 'string' || !(allowed as readonly string[]).includes(raw)) {
    throw new Error(
      `Invalid environment: ${key} must be one of ${allowed.join(', ')} (got ${String(raw)})`,
    );
  }
  return raw as T;
}

function assertSecureOutsideDevelopment(raw: string, key: string, nodeEnv: NodeEnv): void {
  if (nodeEnv === 'development' || nodeEnv === 'test') {
    return;
  }
  const url = new URL(raw);
  if (url.protocol !== 'https:') {
    throw new Error(`Invalid environment: ${key} must use HTTPS outside development/test`);
  }
}

function parseHttpUrl(
  config: Record<string, unknown>,
  key: string,
  nodeEnv: NodeEnv,
  developmentDefault: string,
): string {
  const raw = stringWithDevelopmentDefault(config, key, nodeEnv, developmentDefault);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid environment: ${key} must be a valid URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Invalid environment: ${key} must be an HTTP or HTTPS URL`);
  }
  assertSecureOutsideDevelopment(raw, key, nodeEnv);
  return raw;
}

function parseOptionalHttpUrl(
  config: Record<string, unknown>,
  key: string,
  nodeEnv: NodeEnv,
): string | undefined {
  const raw = config[key];
  if (raw === undefined || raw === '') {
    return undefined;
  }
  const value = requireString(config, key);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid environment: ${key} must be a valid URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Invalid environment: ${key} must be an HTTP or HTTPS URL`);
  }
  assertSecureOutsideDevelopment(value, key, nodeEnv);
  return value;
}

function parseJwtAlgorithms(
  config: Record<string, unknown>,
  key: string,
  nodeEnv: NodeEnv,
): JwtAlgorithm[] {
  const raw = config[key];
  let parts: string[];
  if (raw === undefined || raw === '') {
    if (nodeEnv === 'production') {
      throw new Error(`Invalid environment: ${key} is required in production`);
    }
    parts = ['RS256'];
  } else {
    parts = String(raw)
      .split(',')
      .map((part) => part.trim());
  }

  if (parts.length === 0 || parts.some((part) => part === '')) {
    throw new Error(`Invalid environment: ${key} must be a comma-separated algorithm list`);
  }
  const result: JwtAlgorithm[] = [];
  for (const part of parts) {
    if (!(ALLOWED_JWT_ALGORITHMS as readonly string[]).includes(part)) {
      throw new Error(
        `Invalid environment: ${key} contains an unsupported or dangerous algorithm: ${part}`,
      );
    }
    result.push(part as JwtAlgorithm);
  }
  return result;
}

function assertBackoffRange(key: string, initial: number, maximum: number): void {
  if (maximum < initial) {
    throw new Error(`Invalid environment: ${key} maximum must be greater than or equal to its initial value`);
  }
}

function isDevelopmentConsumerUser(username: string): boolean {
  const lower = username.toLowerCase();
  return (
    username === RUNTIME_AMQP_CONSUMER_USER ||
    lower.endsWith('-dev') ||
    lower.includes('change_me') ||
    lower.includes('local-dev') ||
    lower.includes('example.invalid')
  );
}

function assertProductionCreatedbDisabled(nodeEnv: NodeEnv, createdb: boolean): void {
  if (nodeEnv === 'production' && createdb) {
    throw new Error(
      'Invalid environment: development CREATEDB bootstrap privilege is refused when NODE_ENV=production',
    );
  }
}

export function assertM2ProductionGuards(env: ConsumerEnv | AppEnv): void {
  if (env.NODE_ENV !== 'production') {
    return;
  }

  if (env.DEPLOYMENT_ENVIRONMENT === 'staging') {
    const validStagingGroup =
      env.RABBITMQ_QUORUM_GROUP_SIZE === 1 ||
      (env.RABBITMQ_QUORUM_GROUP_SIZE >= 3 && env.RABBITMQ_QUORUM_GROUP_SIZE % 2 === 1);
    if (!validStagingGroup) {
      throw new Error(
        'Invalid environment: staging RABBITMQ_QUORUM_GROUP_SIZE must be 1 or an odd integer >= 3',
      );
    }
  } else if (env.RABBITMQ_QUORUM_GROUP_SIZE < 3 || env.RABBITMQ_QUORUM_GROUP_SIZE % 2 === 0) {
    throw new Error(
      'Invalid environment: production RABBITMQ_QUORUM_GROUP_SIZE must be an odd integer >= 3',
    );
  }

  assertProductionCreatedbDisabled(env.NODE_ENV, env.DB_BOOTSTRAP_CREATEDB);

  if (isDevelopmentConsumerUser(env.AMQP_CONSUMER_USER)) {
    throw new Error(
      'Invalid environment: development or placeholder AMQP_CONSUMER_USER is not permitted when NODE_ENV=production (T1)',
    );
  }
}

function defaultWhenDevelopment(
  nodeEnv: NodeEnv,
  value: number,
): IntegerOptions {
  return nodeEnv === 'production' ? { min: 1 } : { min: 1, defaultValue: value };
}

function parseNodeEnv(config: Record<string, unknown>): NodeEnv {
  const nodeEnvRaw = config['NODE_ENV'];
  if (nodeEnvRaw === undefined || nodeEnvRaw === '') {
    throw new Error('Invalid environment: NODE_ENV is required (development, test or production)');
  }
  if (typeof nodeEnvRaw === 'string' && isNodeEnv(nodeEnvRaw)) {
    return nodeEnvRaw;
  }
  throw new Error(
    `Invalid environment: NODE_ENV must be one of ${NODE_ENVS.join(', ')} (got ${String(nodeEnvRaw)})`,
  );
}

function parseDatabaseRuntimeUser(config: Record<string, unknown>): string {
  const raw = config['DATABASE_RUNTIME_USER'];
  if (raw === undefined || raw === '') {
    return RUNTIME_DATABASE_USER;
  }
  if (typeof raw !== 'string') {
    throw new Error('Invalid environment: DATABASE_RUNTIME_USER must be a string');
  }
  const value = raw.trim();
  if (!DATABASE_RUNTIME_USER_PATTERN.test(value)) {
    throw new Error(
      'Invalid environment: DATABASE_RUNTIME_USER must be a valid PostgreSQL role identifier',
    );
  }
  if (FORBIDDEN_DATABASE_RUNTIME_USERS.has(value.toLowerCase())) {
    throw new Error(
      `Invalid environment: DATABASE_RUNTIME_USER must not be a privileged or migration role (${value})`,
    );
  }
  return value;
}

function parseCommonFields(
  config: Record<string, unknown>,
  nodeEnv: NodeEnv,
): CommonRuntimeEnv {
  const databaseRuntimeUser = parseDatabaseRuntimeUser(config);
  return {
    NODE_ENV: nodeEnv,
    DEPLOYMENT_ENVIRONMENT: parseDeploymentEnvironment(config, nodeEnv),
    DATABASE_RUNTIME_USER: databaseRuntimeUser,
    DATABASE_URL: parseUrlWithIdentity(
      config,
      'DATABASE_URL',
      databaseRuntimeUser,
      ['postgresql:', 'postgres:'],
    ),
    INGEST_VISIBILITY_LAG_SECONDS: parseInteger(
      config,
      'INGEST_VISIBILITY_LAG_SECONDS',
      defaultWhenDevelopment(nodeEnv, 30),
    ),
    INGEST_TRANSACTION_TIMEOUT_MS: parseInteger(
      config,
      'INGEST_TRANSACTION_TIMEOUT_MS',
      defaultWhenDevelopment(nodeEnv, 25_000),
    ),
    DB_BOOTSTRAP_CREATEDB: parseBoolean(config, 'DB_BOOTSTRAP_CREATEDB', false),
  };
}

function parseApiOnlyFields(
  config: Record<string, unknown>,
  nodeEnv: NodeEnv,
): Omit<ApiEnv, keyof CommonRuntimeEnv> {
  const portRaw = config['PORT'];
  const port = portRaw === undefined || portRaw === '' ? 3100 : Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid environment: PORT must be an integer between 1 and 65535 (got ${String(portRaw)})`,
    );
  }

  return {
    PORT: port,
    HOST: parseBindHost(config, 'HOST', DEFAULT_BIND_HOST),

    KEYCLOAK_ISSUER_URL: parseHttpUrl(
      config,
      'KEYCLOAK_ISSUER_URL',
      nodeEnv,
      'http://127.0.0.1:8180/realms/audit-dev',
    ),
    KEYCLOAK_CLIENT_ID: stringWithDevelopmentDefault(
      config,
      'KEYCLOAK_CLIENT_ID',
      nodeEnv,
      'audit-service',
    ),
    KEYCLOAK_AUDIENCE: stringWithDevelopmentDefault(
      config,
      'KEYCLOAK_AUDIENCE',
      nodeEnv,
      'audit-service',
    ),
    KEYCLOAK_ROLE_SOURCE: parseEnum(
      config,
      'KEYCLOAK_ROLE_SOURCE',
      KEYCLOAK_ROLE_SOURCES,
      nodeEnv,
      'realm',
    ),
    KEYCLOAK_AUDIT_READ_ROLE: stringWithDevelopmentDefault(
      config,
      'KEYCLOAK_AUDIT_READ_ROLE',
      nodeEnv,
      'audit.read',
    ),
    KEYCLOAK_TOKEN_TYPE: parseEnum(
      config,
      'KEYCLOAK_TOKEN_TYPE',
      KEYCLOAK_TOKEN_TYPES,
      nodeEnv,
      'Bearer',
    ),
    KEYCLOAK_JWKS_URI: parseOptionalHttpUrl(config, 'KEYCLOAK_JWKS_URI', nodeEnv),
    KEYCLOAK_HTTP_TIMEOUT_MS: parseInteger(
      config,
      'KEYCLOAK_HTTP_TIMEOUT_MS',
      defaultWhenDevelopment(nodeEnv, 5_000),
    ),
    KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS: parseInteger(
      config,
      'KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS',
      defaultWhenDevelopment(nodeEnv, 300),
    ),
    KEYCLOAK_CLOCK_TOLERANCE_SECONDS: parseInteger(
      config,
      'KEYCLOAK_CLOCK_TOLERANCE_SECONDS',
      {
        min: 0,
        ...(nodeEnv === 'production' ? {} : { defaultValue: 10 }),
      },
    ),
    KEYCLOAK_ALLOWED_ALGORITHMS: parseJwtAlgorithms(
      config,
      'KEYCLOAK_ALLOWED_ALGORITHMS',
      nodeEnv,
    ),

    AUDIT_READ_SCOPE: parseAuditReadScope(config),
    AUDIT_READ_POLICY_FILE: optionalStringValue(config, 'AUDIT_READ_POLICY_FILE'),
    AUDIT_SYNTHETIC_DATA_ONLY: parseBoolean(config, 'AUDIT_SYNTHETIC_DATA_ONLY', false),

    AUDIT_CURSOR_HMAC_KEY: requireString(config, 'AUDIT_CURSOR_HMAC_KEY'),
    AUDIT_CURSOR_ACTIVE_KEY_ID: requireString(config, 'AUDIT_CURSOR_ACTIVE_KEY_ID'),
    AUDIT_CURSOR_PREVIOUS_HMAC_KEY: optionalStringValue(
      config,
      'AUDIT_CURSOR_PREVIOUS_HMAC_KEY',
    ),
    AUDIT_CURSOR_PREVIOUS_KEY_ID: optionalStringValue(config, 'AUDIT_CURSOR_PREVIOUS_KEY_ID'),
    AUDIT_CURSOR_TTL_SECONDS: parseInteger(config, 'AUDIT_CURSOR_TTL_SECONDS', {
      min: 1,
      max: CURSOR_TTL_MAX_SECONDS,
      ...(nodeEnv === 'production' ? {} : { defaultValue: 900 }),
    }),

    QUERY_RATE_LIMIT_WINDOW_SECONDS: parseInteger(
      config,
      'QUERY_RATE_LIMIT_WINDOW_SECONDS',
      defaultWhenDevelopment(nodeEnv, 60),
    ),
    QUERY_RATE_LIMIT_MAX_REQUESTS: parseInteger(
      config,
      'QUERY_RATE_LIMIT_MAX_REQUESTS',
      defaultWhenDevelopment(nodeEnv, 120),
    ),
    QUERY_RATE_LIMIT_MAX_KEYS: parseInteger(config, 'QUERY_RATE_LIMIT_MAX_KEYS', {
      min: 1,
      max: QUERY_RATE_LIMIT_MAX_KEYS_LIMIT,
      ...(nodeEnv === 'production' ? {} : { defaultValue: 10_000 }),
    }),

    BATCH_STALE_AFTER_SECONDS: parseInteger(
      config,
      'BATCH_STALE_AFTER_SECONDS',
      defaultWhenDevelopment(nodeEnv, 3_600),
    ),
    ENABLE_HSTS: parseBoolean(config, 'ENABLE_HSTS', false),
  };
}

function parseConsumerOnlyFields(
  config: Record<string, unknown>,
  nodeEnv: NodeEnv,
): Omit<ConsumerEnv, keyof CommonRuntimeEnv> {
  const maxMessageSize = parseInteger(config, 'RABBITMQ_MAX_MESSAGE_SIZE', { min: 1 });
  if (maxMessageSize !== RABBITMQ_MAX_MESSAGE_SIZE) {
    throw new Error(
      `Invalid environment: RABBITMQ_MAX_MESSAGE_SIZE must be exactly ${RABBITMQ_MAX_MESSAGE_SIZE} (got ${maxMessageSize})`,
    );
  }

  const amqpConsumerUser = stringWithDevelopmentDefault(
    config,
    'AMQP_CONSUMER_USER',
    nodeEnv,
    RUNTIME_AMQP_CONSUMER_USER,
  );

  return {
    AMQP_CONSUMER_USER: amqpConsumerUser,
    AMQP_CONSUMER_URL: parseUrlWithIdentity(
      config,
      'AMQP_CONSUMER_URL',
      amqpConsumerUser,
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

    CONSUMER_METRICS_HOST: parseBindHost(
      config,
      'CONSUMER_METRICS_HOST',
      DEFAULT_BIND_HOST,
    ),
    CONSUMER_METRICS_PORT: parseInteger(config, 'CONSUMER_METRICS_PORT', {
      min: 1,
      max: 65535,
      defaultValue: DEFAULT_CONSUMER_METRICS_PORT,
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
  };
}

function finalizeApiRuntime(env: ApiEnv, optionalConsumerUrl: string | undefined): void {
  validateCursorKeyConfig({
    activeKey: env.AUDIT_CURSOR_HMAC_KEY,
    activeKeyId: env.AUDIT_CURSOR_ACTIVE_KEY_ID,
    previousKey: env.AUDIT_CURSOR_PREVIOUS_HMAC_KEY ?? '',
    previousKeyId: env.AUDIT_CURSOR_PREVIOUS_KEY_ID ?? '',
  });
  assertVisibilityHorizon({
    lagSeconds: env.INGEST_VISIBILITY_LAG_SECONDS,
    transactionTimeoutMs: env.INGEST_TRANSACTION_TIMEOUT_MS,
  });
  if (env.AUDIT_READ_SCOPE === 'scoped' && env.AUDIT_READ_POLICY_FILE === undefined) {
    throw new Error('Invalid environment: AUDIT_READ_POLICY_FILE is required when AUDIT_READ_SCOPE=scoped');
  }
  assertApiProductionGuards(env);
  assertComposeJwksConfigured({
    NODE_ENV: env.NODE_ENV,
    DATABASE_URL: env.DATABASE_URL,
    AMQP_CONSUMER_URL: optionalConsumerUrl,
    KEYCLOAK_JWKS_URI: env.KEYCLOAK_JWKS_URI,
  });
  assertAuditReadAccessPolicy({
    ...env,
    AMQP_CONSUMER_URL: optionalConsumerUrl,
  });
  assertProductionCreatedbDisabled(env.NODE_ENV, env.DB_BOOTSTRAP_CREATEDB);
}

function finalizeConsumerRuntime(env: ConsumerEnv): void {
  assertVisibilityHorizon({
    lagSeconds: env.INGEST_VISIBILITY_LAG_SECONDS,
    transactionTimeoutMs: env.INGEST_TRANSACTION_TIMEOUT_MS,
  });
  assertConsumerProductionGuards(env);
  assertBackoffRange(
    'AMQP_RECONNECT',
    env.AMQP_RECONNECT_INITIAL_MS,
    env.AMQP_RECONNECT_MAX_MS,
  );
  assertBackoffRange('INGEST_PROBE', env.INGEST_PROBE_INITIAL_MS, env.INGEST_PROBE_MAX_MS);
  assertM2ProductionGuards(env);
}

/** Validate only API-workload environment variables (least-privilege runtime isolation). */
export function validateApiEnv(config: Record<string, unknown>): ApiEnv {
  stripOperatorCredentials(config);
  const nodeEnv = parseNodeEnv(config);
  assertExplicitProductionSettings(config, nodeEnv);

  const env: ApiEnv = {
    ...parseCommonFields(config, nodeEnv),
    ...parseApiOnlyFields(config, nodeEnv),
  };
  const optionalConsumerUrl =
    typeof config['AMQP_CONSUMER_URL'] === 'string' && config['AMQP_CONSUMER_URL'] !== ''
      ? config['AMQP_CONSUMER_URL']
      : undefined;
  finalizeApiRuntime(env, optionalConsumerUrl);
  return env;
}

/** Validate only Consumer-workload environment variables (least-privilege runtime isolation). */
export function validateConsumerEnv(config: Record<string, unknown>): ConsumerEnv {
  stripOperatorCredentials(config);
  const nodeEnv = parseNodeEnv(config);
  assertExplicitProductionSettings(config, nodeEnv, CONSUMER_PRODUCTION_SECURITY_NUMERIC_KEYS);

  const env: ConsumerEnv = {
    ...parseCommonFields(config, nodeEnv),
    ...parseConsumerOnlyFields(config, nodeEnv),
  };
  finalizeConsumerRuntime(env);
  return env;
}

/** Validate the combined runtime environment (shared `.env` compatibility and test helpers). */
export function validateEnv(config: Record<string, unknown>): AppEnv {
  stripOperatorCredentials(config);
  const nodeEnv = parseNodeEnv(config);
  assertExplicitProductionSettings(config, nodeEnv);

  const env: AppEnv = {
    ...parseCommonFields(config, nodeEnv),
    ...parseApiOnlyFields(config, nodeEnv),
    ...parseConsumerOnlyFields(config, nodeEnv),
  };

  finalizeApiRuntime(env, env.AMQP_CONSUMER_URL);
  finalizeConsumerRuntime(env);

  return env;
}

function parseDeploymentEnvironment(
  config: Record<string, unknown>,
  nodeEnv: NodeEnv,
): DeploymentEnvironment {
  const value = parseEnum(
    config,
    'DEPLOYMENT_ENVIRONMENT',
    DEPLOYMENT_ENVIRONMENTS,
    nodeEnv,
    'development',
  );
  if (nodeEnv === 'production' && value === 'development') {
    throw new Error(
      'Invalid environment: DEPLOYMENT_ENVIRONMENT=development is refused when NODE_ENV=production',
    );
  }
  return value;
}

function parseAuditReadScope(
  config: Record<string, unknown>,
): AuditReadScope | undefined {
  const raw = config['AUDIT_READ_SCOPE'];
  if (raw === undefined || raw === '') {
    return undefined;
  }
  if (typeof raw !== 'string' || !(AUDIT_READ_SCOPES as readonly string[]).includes(raw)) {
    throw new Error(
      `Invalid environment: AUDIT_READ_SCOPE must be one of ${AUDIT_READ_SCOPES.join(', ')} (got ${String(raw)})`,
    );
  }
  return raw as AuditReadScope;
}

function isNodeEnv(value: string): value is NodeEnv {
  return (NODE_ENVS as readonly string[]).includes(value);
}
