import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  assertM2ProductionGuards,
  RUNTIME_OPERATOR_ONLY_KEYS,
  validateApiEnv,
  validateConsumerEnv,
  validateEnv,
  type AppEnv,
} from './env.validation.js';
import {
  assertExplicitProductionSettings,
  PRODUCTION_SECURITY_NUMERIC_KEYS,
} from '../auth/oidc-config-guards.js';
import { INTERNAL_COMPOSE_JWKS_URI } from './development-endpoint-allowlist.js';

const runtimeEnvExample = readFileSync(resolve(process.cwd(), '../../.env.example'), 'utf8');
const operatorEnvExample = readFileSync(
  resolve(process.cwd(), '../../.env.operator.example'),
  'utf8',
);

function fullConfig(): Record<string, unknown> {
  return {
    PORT: '3100',
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://audit_app:app_password@127.0.0.1:5433/audit_logs',
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:consumer_password@127.0.0.1:5672',
    RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
    AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
  };
}

function without(config: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...config };
  delete copy[key];
  return copy;
}

function composeRuntimeConfig(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...fullConfig(),
    DATABASE_URL: 'postgresql://audit_app:app_password@postgres:5432/audit_logs?schema=public',
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:consumer_password@rabbitmq:5672/',
    ...overrides,
  };
}

function productionConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...fullConfig(),
    NODE_ENV: 'production',
    DEPLOYMENT_ENVIRONMENT: 'production',
    DATABASE_URL: 'postgresql://audit_app:app_password@db.ops.internal:5432/audit_logs',
    AMQP_CONSUMER_USER: 'audit-consumer-prod',
    AMQP_CONSUMER_URL: 'amqps://audit-consumer-prod:consumer_password@broker.ops.internal:5671',
    KEYCLOAK_ISSUER_URL: 'https://sso.ops.internal/realms/operations',
    KEYCLOAK_CLIENT_ID: 'audit-ops-client',
    KEYCLOAK_AUDIENCE: 'audit-ops-client',
    KEYCLOAK_AUDIT_READ_ROLE: 'ops.audit',
    KEYCLOAK_ROLE_SOURCE: 'realm',
    KEYCLOAK_TOKEN_TYPE: 'Bearer',
    KEYCLOAK_JWKS_URI: 'https://sso.ops.internal/jwks',
    KEYCLOAK_HTTP_TIMEOUT_MS: '5000',
    KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS: '300',
    KEYCLOAK_CLOCK_TOLERANCE_SECONDS: '10',
    KEYCLOAK_ALLOWED_ALGORITHMS: 'RS256',
    AUDIT_READ_SCOPE: 'scoped',
    AUDIT_READ_POLICY_FILE: '/etc/audit/read-policy.json',
    PRODUCER_REGISTRY_FILE: '/etc/audit/producer-registry.json',
    AUDIT_CURSOR_TTL_SECONDS: '900',
    QUERY_RATE_LIMIT_WINDOW_SECONDS: '60',
    QUERY_RATE_LIMIT_MAX_REQUESTS: '120',
    QUERY_RATE_LIMIT_MAX_KEYS: '10000',
    BATCH_STALE_AFTER_SECONDS: '3600',
    INGEST_VISIBILITY_LAG_SECONDS: '30',
    INGEST_TRANSACTION_TIMEOUT_MS: '25000',
    RABBITMQ_QUORUM_GROUP_SIZE: '3',
    RABBITMQ_MAX_LENGTH: '1000',
    RABBITMQ_MAX_LENGTH_BYTES: '1048576',
    REJECTION_STORE_MAX_ROWS: '1000',
    REJECTION_STORE_MAX_BYTES: '1048576',
    REJECTION_STORE_WRITE_RATE_PER_SECOND: '10',
    ...overrides,
  };
}

describe('validateEnv', () => {
  it('accepts a minimal valid environment and applies development defaults', () => {
    const env = validateEnv(fullConfig());

    expect(env).toMatchObject<Partial<AppEnv>>({
      PORT: 3100,
      HOST: '127.0.0.1',
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app:app_password@127.0.0.1:5433/audit_logs',
      AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:consumer_password@127.0.0.1:5672',
      AMQP_PREFETCH: 10,
      AMQP_RECONNECT_INITIAL_MS: 1000,
      AMQP_RECONNECT_MAX_MS: 30000,
      CONSUMER_METRICS_HOST: '127.0.0.1',
      CONSUMER_METRICS_PORT: 3101,
      RABBITMQ_EVENT_EXCHANGE: 'audit.events',
      RABBITMQ_EVENT_QUEUE: 'audit.events.ingest',
      RABBITMQ_ROUTING_KEY: 'audit.event.v1',
      RABBITMQ_DLX: 'audit.events.dlx',
      RABBITMQ_DLQ: 'audit.events.dlq',
      RABBITMQ_DELIVERY_LIMIT: 20,
      RABBITMQ_QUORUM_GROUP_SIZE: 1,
      RABBITMQ_MAX_LENGTH: 100000,
      RABBITMQ_MAX_LENGTH_BYTES: 104857600,
      RABBITMQ_MAX_MESSAGE_SIZE: 1048576,
      PRODUCER_REGISTRY_FILE: 'config/producer-registry.example.json',
      EVENT_SCHEMA_PATH: 'docs/schemas/event.v1.schema.json',
      MAX_EVENT_PAYLOAD_BYTES: 65536,
      MAX_EVENT_JSON_DEPTH: 32,
      INGEST_TRANSIENT_MAX_ATTEMPTS: 3,
      INGEST_TRANSIENT_BACKOFF_MS: [200, 1000, 5000],
      INGEST_PROBE_INITIAL_MS: 1000,
      INGEST_PROBE_MAX_MS: 30000,
      REJECTION_STORE_MAX_ROWS: 1000,
      REJECTION_STORE_MAX_BYTES: 67108864,
      REJECTION_STORE_WRITE_RATE_PER_SECOND: 20,
      REJECTION_STORE_ALERT_RATIO: 0.8,
      REJECTION_STORE_RESEED_INTERVAL_SECONDS: 60,
      KEYCLOAK_ISSUER_URL: 'http://127.0.0.1:8180/realms/audit-dev',
      KEYCLOAK_CLIENT_ID: 'audit-service',
      KEYCLOAK_AUDIENCE: 'audit-service',
      KEYCLOAK_ROLE_SOURCE: 'realm',
      KEYCLOAK_AUDIT_READ_ROLE: 'audit.read',
      KEYCLOAK_TOKEN_TYPE: 'Bearer',
      KEYCLOAK_JWKS_URI: undefined,
      KEYCLOAK_HTTP_TIMEOUT_MS: 5000,
      KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS: 300,
      KEYCLOAK_CLOCK_TOLERANCE_SECONDS: 10,
      KEYCLOAK_ALLOWED_ALGORITHMS: ['RS256'],
      AUDIT_SYNTHETIC_DATA_ONLY: false,
      AUDIT_CURSOR_TTL_SECONDS: 900,
      QUERY_RATE_LIMIT_WINDOW_SECONDS: 60,
      QUERY_RATE_LIMIT_MAX_REQUESTS: 120,
      QUERY_RATE_LIMIT_MAX_KEYS: 10000,
      BATCH_STALE_AFTER_SECONDS: 3600,
      INGEST_VISIBILITY_LAG_SECONDS: 30,
      INGEST_TRANSACTION_TIMEOUT_MS: 25000,
      ENABLE_HSTS: false,
      DB_BOOTSTRAP_CREATEDB: false,
    });
  });

  it('documents every runtime setting in the runtime environment example', () => {
    for (const key of Object.keys(validateEnv(fullConfig()))) {
      expect(runtimeEnvExample).toMatch(new RegExp(`^${key}=`, 'm'));
    }
  });

  it('keeps operator/test credentials out of the runtime environment example', () => {
    for (const key of RUNTIME_OPERATOR_ONLY_KEYS) {
      expect(runtimeEnvExample).not.toMatch(new RegExp(`^${key}=`, 'm'));
      expect(operatorEnvExample).toMatch(new RegExp(`^${key}=`, 'm'));
    }
  });

  it('declares exactly the approved operator/test-only keys in order', () => {
    expect(RUNTIME_OPERATOR_ONLY_KEYS).toEqual([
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
    ]);
  });

  it('ignores every operator/test-only credential rather than reading it', () => {
    const config = fullConfig();
    for (const key of RUNTIME_OPERATOR_ONLY_KEYS) {
      config[key] = 'operator-only-value';
    }

    const env = validateEnv(config) as unknown as Record<string, unknown>;
    for (const key of RUNTIME_OPERATOR_ONLY_KEYS) {
      expect(env).not.toHaveProperty(key);
    }
  });

  it('strips operator/test credentials from the runtime process environment', () => {
    const config = fullConfig();
    for (const key of RUNTIME_OPERATOR_ONLY_KEYS) {
      config[key] = 'operator-only-value';
      process.env[key] = 'operator-only-value';
    }

    validateEnv(config);

    for (const key of RUNTIME_OPERATOR_ONLY_KEYS) {
      expect(config).not.toHaveProperty(key);
      expect(process.env[key]).toBeUndefined();
    }
  });

  it('defaults PORT to 3100 when unset or empty', () => {
    expect(validateEnv(without(fullConfig(), 'PORT'))['PORT']).toBe(3100);
    expect(validateEnv({ ...fullConfig(), PORT: '' })['PORT']).toBe(3100);
  });

  it.each(['1', '65535'])('accepts PORT at the boundary %s', (port) => {
    expect(validateEnv({ ...fullConfig(), PORT: port })['PORT']).toBe(Number(port));
  });

  it.each([
    ['abc', 'abc'],
    ['a fraction 1.5', '1.5'],
    ['zero 0', '0'],
    ['negative -1', '-1'],
    ['too large 65536', '65536'],
  ])('rejects invalid PORT (%s)', (_label, port) => {
    expect(() => validateEnv({ ...fullConfig(), PORT: port })).toThrow(
      /PORT must be an integer between 1 and 65535/,
    );
  });

  describe('bind hosts and consumer metrics port', () => {
    it('defaults both bind hosts to loopback and the consumer port to 3101', () => {
      const env = validateEnv(fullConfig());
      expect(env.HOST).toBe('127.0.0.1');
      expect(env.CONSUMER_METRICS_HOST).toBe('127.0.0.1');
      expect(env.CONSUMER_METRICS_PORT).toBe(3101);
    });

    it('treats empty host and port values as unset defaults', () => {
      const env = validateEnv({
        ...fullConfig(),
        HOST: '',
        CONSUMER_METRICS_HOST: '',
        CONSUMER_METRICS_PORT: '',
      });
      expect(env.HOST).toBe('127.0.0.1');
      expect(env.CONSUMER_METRICS_HOST).toBe('127.0.0.1');
      expect(env.CONSUMER_METRICS_PORT).toBe(3101);
    });

    it.each(['127.0.0.1', '0.0.0.0'])('accepts the bind host %s for both listeners', (host) => {
      const env = validateEnv({
        ...fullConfig(),
        HOST: host,
        CONSUMER_METRICS_HOST: host,
      });
      expect(env.HOST).toBe(host);
      expect(env.CONSUMER_METRICS_HOST).toBe(host);
    });

    it.each([
      ['a floating hostname', 'localhost'],
      ['another loopback address', '127.0.0.2'],
      ['a wildcard with a port suffix', '0.0.0.0:3100'],
      ['surrounding whitespace', ' 127.0.0.1 '],
      ['a private address', '10.0.0.1'],
      ['an IPv6 address', '::'],
      ['a non-string value', 42],
    ])('rejects HOST with %s using a sanitized error', (_label, host) => {
      expect(() => validateEnv({ ...fullConfig(), HOST: host })).toThrow(
        'Invalid environment: HOST must be exactly 127.0.0.1 or 0.0.0.0',
      );
    });

    it.each([
      ['a floating hostname', 'localhost'],
      ['another loopback address', '127.0.0.2'],
      ['a wildcard with a port suffix', '0.0.0.0:3101'],
      ['surrounding whitespace', '0.0.0.0 '],
      ['a non-string value', 42],
    ])(
      'rejects CONSUMER_METRICS_HOST with %s using a sanitized error',
      (_label, host) => {
        expect(() => validateEnv({ ...fullConfig(), CONSUMER_METRICS_HOST: host })).toThrow(
          'Invalid environment: CONSUMER_METRICS_HOST must be exactly 127.0.0.1 or 0.0.0.0',
        );
      },
    );

    it.each(['1', '65535'])('accepts CONSUMER_METRICS_PORT at the boundary %s', (port) => {
      expect(validateEnv({ ...fullConfig(), CONSUMER_METRICS_PORT: port })['CONSUMER_METRICS_PORT']).toBe(
        Number(port),
      );
    });

    it.each([
      ['zero', '0'],
      ['too large', '65536'],
      ['a fraction', '1.5'],
      ['text', 'many'],
    ])('rejects CONSUMER_METRICS_PORT %s', (_label, port) => {
      expect(() => validateEnv({ ...fullConfig(), CONSUMER_METRICS_PORT: port })).toThrow(
        /CONSUMER_METRICS_PORT must be an integer between 1 and 65535/,
      );
    });
  });

  it('requires an explicit NODE_ENV (unset or empty fails closed)', () => {
    expect(() => validateEnv(without(fullConfig(), 'NODE_ENV'))).toThrow(
      /NODE_ENV is required/,
    );
    expect(() => validateEnv({ ...fullConfig(), NODE_ENV: '' })).toThrow(/NODE_ENV is required/);
  });

  it.each(['development', 'test'])('accepts the allowlisted NODE_ENV %s', (nodeEnv) => {
    expect(validateEnv({ ...fullConfig(), NODE_ENV: nodeEnv })['NODE_ENV']).toBe(nodeEnv);
  });

  it('accepts a valid production/staging configuration when O1, T1, and quorum requirements are satisfied', () => {
    const prod = validateEnv(productionConfig());
    expect(prod.NODE_ENV).toBe('production');
    expect(prod.DEPLOYMENT_ENVIRONMENT).toBe('production');
    expect(prod.AMQP_CONSUMER_USER).toBe('audit-consumer-prod');
    expect(prod.AUDIT_READ_SCOPE).toBe('scoped');

    const staging = validateEnv(
      productionConfig({
        DEPLOYMENT_ENVIRONMENT: 'staging',
        RABBITMQ_QUORUM_GROUP_SIZE: '1',
      }),
    );
    expect(staging.DEPLOYMENT_ENVIRONMENT).toBe('staging');
    expect(staging.RABBITMQ_QUORUM_GROUP_SIZE).toBe(1);
  });

  it('rejects DEPLOYMENT_ENVIRONMENT=development when NODE_ENV=production', () => {
    expect(() =>
      validateEnv(productionConfig({ DEPLOYMENT_ENVIRONMENT: 'development' })),
    ).toThrow(/DEPLOYMENT_ENVIRONMENT=development is refused when NODE_ENV=production/);
  });

  it.each([
    ['an unknown name', 'staging'],
    ['wrong casing', 'Production'],
    ['whitespace', ' production '],
    ['the empty-ish string " "', ' '],
  ])('rejects NODE_ENV with %s', (_label, nodeEnv) => {
    expect(() => validateEnv({ ...fullConfig(), NODE_ENV: nodeEnv })).toThrow(
      /NODE_ENV must be one of development, test, production/,
    );
  });

  it('rejects a non-string NODE_ENV', () => {
    expect(() => validateEnv({ ...fullConfig(), NODE_ENV: 42 })).toThrow(
      /NODE_ENV must be one of development, test, production \(got 42\)/,
    );
  });

  describe('DATABASE_URL runtime identity', () => {
    it('rejects missing, empty, whitespace and non-string values', () => {
      expect(() => validateEnv(without(fullConfig(), 'DATABASE_URL'))).toThrow(
        /DATABASE_URL must be a non-empty string/,
      );
      expect(() => validateEnv({ ...fullConfig(), DATABASE_URL: '' })).toThrow(
        /DATABASE_URL must be a non-empty string/,
      );
      expect(() => validateEnv({ ...fullConfig(), DATABASE_URL: '   ' })).toThrow(
        /DATABASE_URL must be a non-empty string/,
      );
      expect(() => validateEnv({ ...fullConfig(), DATABASE_URL: 42 })).toThrow(
        /DATABASE_URL must be a non-empty string/,
      );
    });

    it('rejects a malformed URL', () => {
      expect(() => validateEnv({ ...fullConfig(), DATABASE_URL: 'not a url' })).toThrow(
        /DATABASE_URL must be a valid URL/,
      );
    });

    it('rejects a non-PostgreSQL protocol', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), DATABASE_URL: 'mysql://audit_app:p@127.0.0.1:5433/db' }),
      ).toThrow(/DATABASE_URL must use one of these protocols/);
    });

    it.each(['audit', 'audit_migrator', 'postgres', 'AUDIT_APP'])(
      'rejects the privileged database identity %s',
      (username) => {
        expect(() =>
          validateEnv({
            ...fullConfig(),
            DATABASE_URL: `postgresql://${username}:p@127.0.0.1:5433/audit_logs`,
          }),
        ).toThrow(/DATABASE_URL must authenticate as exactly audit_app/);
      },
    );

    it('rejects an empty username and reports it clearly', () => {
      expect(() =>
        validateEnv({
          ...fullConfig(),
          DATABASE_URL: 'postgresql://:p@127.0.0.1:5433/audit_logs',
        }),
      ).toThrow(/\(got <empty>\)/);
    });

    it('accepts the postgres: protocol alias', () => {
      expect(
        validateEnv({
          ...fullConfig(),
          DATABASE_URL: 'postgres://audit_app:p@127.0.0.1:5433/audit_logs',
        })['DATABASE_URL'],
      ).toBe('postgres://audit_app:p@127.0.0.1:5433/audit_logs');
    });

    it('supports an explicit non-privileged DATABASE_RUNTIME_USER matching DATABASE_URL', () => {
      const env = validateEnv({
        ...fullConfig(),
        DATABASE_RUNTIME_USER: 'centeralize_admin_logs',
        DATABASE_URL: 'postgresql://centeralize_admin_logs:p@127.0.0.1:5433/centeralize_admin_logs',
      });
      expect(env.DATABASE_RUNTIME_USER).toBe('centeralize_admin_logs');
      expect(env.DATABASE_URL).toBe(
        'postgresql://centeralize_admin_logs:p@127.0.0.1:5433/centeralize_admin_logs',
      );
    });

    it('rejects non-string, invalid, and privileged DATABASE_RUNTIME_USER values', () => {
      expect(() =>
        validateEnv({
          ...fullConfig(),
          DATABASE_RUNTIME_USER: 123,
        }),
      ).toThrow(/DATABASE_RUNTIME_USER must be a string/);

      expect(() =>
        validateEnv({
          ...fullConfig(),
          DATABASE_RUNTIME_USER: 'bad user!',
        }),
      ).toThrow(/DATABASE_RUNTIME_USER must be a valid PostgreSQL role identifier/);

      for (const forbidden of ['postgres', 'ROOT', 'admin', 'superuser', 'audit_migrator', 'audit_bootstrap']) {
        expect(() =>
          validateEnv({
            ...fullConfig(),
            DATABASE_RUNTIME_USER: forbidden,
            DATABASE_URL: `postgresql://${forbidden}:p@127.0.0.1:5433/audit_logs`,
          }),
        ).toThrow(/DATABASE_RUNTIME_USER must not be a privileged or migration role/);
      }
    });

    it('rejects DATABASE_URL mismatching an explicit DATABASE_RUNTIME_USER', () => {
      expect(() =>
        validateEnv({
          ...fullConfig(),
          DATABASE_RUNTIME_USER: 'centeralize_admin_logs',
          DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/centeralize_admin_logs',
        }),
      ).toThrow(/DATABASE_URL must authenticate as exactly centeralize_admin_logs/);
    });
  });

  describe('AMQP_CONSUMER_URL runtime identity', () => {
    it('rejects missing, empty and non-string values', () => {
      expect(() => validateEnv(without(fullConfig(), 'AMQP_CONSUMER_URL'))).toThrow(
        /AMQP_CONSUMER_URL must be a non-empty string/,
      );
      expect(() => validateEnv({ ...fullConfig(), AMQP_CONSUMER_URL: '' })).toThrow(
        /AMQP_CONSUMER_URL must be a non-empty string/,
      );
      expect(() => validateEnv({ ...fullConfig(), AMQP_CONSUMER_URL: 42 })).toThrow(
        /AMQP_CONSUMER_URL must be a non-empty string/,
      );
    });

    it('rejects a malformed URL and a non-AMQP protocol', () => {
      expect(() => validateEnv({ ...fullConfig(), AMQP_CONSUMER_URL: 'not a url' })).toThrow(
        /AMQP_CONSUMER_URL must be a valid URL/,
      );
      expect(() =>
        validateEnv({ ...fullConfig(), AMQP_CONSUMER_URL: 'http://audit-consumer-dev:p@host' }),
      ).toThrow(/AMQP_CONSUMER_URL must use one of these protocols/);
    });

    it.each(['audit-bootstrap', 'audit-producer-dev', 'audit', 'RABBITMQ_DEFAULT_USER'])(
      'rejects the non-consumer broker identity %s',
      (username) => {
        expect(() =>
          validateEnv({
            ...fullConfig(),
            AMQP_CONSUMER_URL: `amqp://${username}:p@127.0.0.1:5672`,
          }),
        ).toThrow(/AMQP_CONSUMER_URL must authenticate as exactly audit-consumer-dev/);
      },
    );

    it('rejects an empty username and reports it clearly', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), AMQP_CONSUMER_URL: 'amqp://:p@127.0.0.1:5672' }),
      ).toThrow(/\(got <empty>\)/);
    });

    it('accepts the amqps: protocol alias', () => {
      expect(
        validateEnv({
          ...fullConfig(),
          AMQP_CONSUMER_URL: 'amqps://audit-consumer-dev:p@127.0.0.1:5671',
        })['AMQP_CONSUMER_URL'],
      ).toBe('amqps://audit-consumer-dev:p@127.0.0.1:5671');
    });

    it('validates AMQP_CONSUMER_URL username against explicit AMQP_CONSUMER_USER', () => {
      const env = validateEnv({
        ...fullConfig(),
        AMQP_CONSUMER_USER: 'audit-consumer-custom',
        AMQP_CONSUMER_URL: 'amqp://audit-consumer-custom:p@127.0.0.1:5672',
      });
      expect(env.AMQP_CONSUMER_USER).toBe('audit-consumer-custom');
      expect(() =>
        validateEnv({
          ...fullConfig(),
          AMQP_CONSUMER_USER: 'audit-consumer-custom',
          AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@127.0.0.1:5672',
        }),
      ).toThrow(/AMQP_CONSUMER_URL must authenticate as exactly audit-consumer-custom/);
    });
  });

  describe('integer settings', () => {
    it('defaults and accepts a custom prefetch', () => {
      expect(validateEnv({ ...fullConfig(), AMQP_PREFETCH: '1' })['AMQP_PREFETCH']).toBe(1);
    });

    it.each([
      ['zero', '0'],
      ['a fraction', '1.5'],
      ['text', 'many'],
    ])('rejects prefetch %s', (_label, value) => {
      expect(() => validateEnv({ ...fullConfig(), AMQP_PREFETCH: value })).toThrow(
        /AMQP_PREFETCH must be an integer >= 1/,
      );
    });

    it('requires RABBITMQ_MAX_MESSAGE_SIZE and accepts only exactly 1 MiB', () => {
      expect(() => validateEnv(without(fullConfig(), 'RABBITMQ_MAX_MESSAGE_SIZE'))).toThrow(
        /RABBITMQ_MAX_MESSAGE_SIZE is required/,
      );
      expect(() => validateEnv({ ...fullConfig(), RABBITMQ_MAX_MESSAGE_SIZE: '' })).toThrow(
        /RABBITMQ_MAX_MESSAGE_SIZE is required/,
      );
      expect(() => validateEnv({ ...fullConfig(), RABBITMQ_MAX_MESSAGE_SIZE: '1048575' })).toThrow(
        /RABBITMQ_MAX_MESSAGE_SIZE must be exactly 1048576/,
      );
      expect(() => validateEnv({ ...fullConfig(), RABBITMQ_MAX_MESSAGE_SIZE: '1048577' })).toThrow(
        /RABBITMQ_MAX_MESSAGE_SIZE must be exactly 1048576/,
      );
      expect(() => validateEnv({ ...fullConfig(), RABBITMQ_MAX_MESSAGE_SIZE: '1.5' })).toThrow(
        /RABBITMQ_MAX_MESSAGE_SIZE must be an integer >= 1/,
      );
    });

    it('rejects RABBITMQ_DELIVERY_LIMIT=-1 and other non-positive values', () => {
      for (const value of ['-1', '0', '1.5', 'abc']) {
        expect(() =>
          validateEnv({ ...fullConfig(), RABBITMQ_DELIVERY_LIMIT: value }),
        ).toThrow(/RABBITMQ_DELIVERY_LIMIT must be an integer >= 1/);
      }
    });

    it('enforces the payload limit boundaries 1 and 65536 and rejects 65537', () => {
      expect(validateEnv({ ...fullConfig(), MAX_EVENT_PAYLOAD_BYTES: '1' })['MAX_EVENT_PAYLOAD_BYTES']).toBe(1);
      expect(validateEnv({ ...fullConfig(), MAX_EVENT_PAYLOAD_BYTES: '65536' })['MAX_EVENT_PAYLOAD_BYTES']).toBe(65536);
      expect(() => validateEnv({ ...fullConfig(), MAX_EVENT_PAYLOAD_BYTES: '0' })).toThrow(
        /MAX_EVENT_PAYLOAD_BYTES must be an integer between 1 and 65536/,
      );
      expect(() => validateEnv({ ...fullConfig(), MAX_EVENT_PAYLOAD_BYTES: '65537' })).toThrow(
        /MAX_EVENT_PAYLOAD_BYTES must be an integer between 1 and 65536/,
      );
    });

    it('enforces the depth limit boundaries 1 and 32 and rejects 33', () => {
      expect(validateEnv({ ...fullConfig(), MAX_EVENT_JSON_DEPTH: '1' })['MAX_EVENT_JSON_DEPTH']).toBe(1);
      expect(validateEnv({ ...fullConfig(), MAX_EVENT_JSON_DEPTH: '32' })['MAX_EVENT_JSON_DEPTH']).toBe(32);
      expect(() => validateEnv({ ...fullConfig(), MAX_EVENT_JSON_DEPTH: '0' })).toThrow(
        /MAX_EVENT_JSON_DEPTH must be an integer between 1 and 32/,
      );
      expect(() => validateEnv({ ...fullConfig(), MAX_EVENT_JSON_DEPTH: '33' })).toThrow(
        /MAX_EVENT_JSON_DEPTH must be an integer between 1 and 32/,
      );
    });

    it('accepts custom numeric values for the remaining settings', () => {
      const env = validateEnv({
        ...fullConfig(),
        RABBITMQ_DELIVERY_LIMIT: '5',
        RABBITMQ_QUORUM_GROUP_SIZE: '1',
        RABBITMQ_MAX_LENGTH: '500',
        RABBITMQ_MAX_LENGTH_BYTES: '5000',
        INGEST_TRANSIENT_MAX_ATTEMPTS: '2',
        INGEST_PROBE_INITIAL_MS: '10',
        INGEST_PROBE_MAX_MS: '20',
        REJECTION_STORE_MAX_ROWS: '7',
        REJECTION_STORE_MAX_BYTES: '70',
        REJECTION_STORE_WRITE_RATE_PER_SECOND: '3',
        REJECTION_STORE_RESEED_INTERVAL_SECONDS: '5',
      });
      expect(env).toMatchObject({
        RABBITMQ_DELIVERY_LIMIT: 5,
        RABBITMQ_QUORUM_GROUP_SIZE: 1,
        RABBITMQ_MAX_LENGTH: 500,
        RABBITMQ_MAX_LENGTH_BYTES: 5000,
        INGEST_TRANSIENT_MAX_ATTEMPTS: 2,
        INGEST_PROBE_INITIAL_MS: 10,
        INGEST_PROBE_MAX_MS: 20,
        REJECTION_STORE_MAX_ROWS: 7,
        REJECTION_STORE_MAX_BYTES: 70,
        REJECTION_STORE_WRITE_RATE_PER_SECOND: 3,
        REJECTION_STORE_RESEED_INTERVAL_SECONDS: 5,
      });
    });
  });

  describe('string settings', () => {
    it('accepts custom topology names and paths', () => {
      const env = validateEnv({
        ...fullConfig(),
        RABBITMQ_EVENT_EXCHANGE: 'custom.events',
        RABBITMQ_EVENT_QUEUE: 'custom.ingest',
        RABBITMQ_ROUTING_KEY: 'custom.v1',
        RABBITMQ_DLX: 'custom.dlx',
        RABBITMQ_DLQ: 'custom.dlq',
        PRODUCER_REGISTRY_FILE: '/tmp/registry.json',
        EVENT_SCHEMA_PATH: '/tmp/schema.json',
      });
      expect(env).toMatchObject({
        RABBITMQ_EVENT_EXCHANGE: 'custom.events',
        RABBITMQ_EVENT_QUEUE: 'custom.ingest',
        RABBITMQ_ROUTING_KEY: 'custom.v1',
        RABBITMQ_DLX: 'custom.dlx',
        RABBITMQ_DLQ: 'custom.dlq',
        PRODUCER_REGISTRY_FILE: '/tmp/registry.json',
        EVENT_SCHEMA_PATH: '/tmp/schema.json',
      });
    });

    it.each([
      'RABBITMQ_EVENT_EXCHANGE',
      'RABBITMQ_EVENT_QUEUE',
      'RABBITMQ_ROUTING_KEY',
      'RABBITMQ_DLX',
      'RABBITMQ_DLQ',
      'PRODUCER_REGISTRY_FILE',
      'EVENT_SCHEMA_PATH',
    ])('rejects an empty %s', (key) => {
      expect(() => validateEnv({ ...fullConfig(), [key]: '' })).toThrow(
        new RegExp(`${key} must be a non-empty string`),
      );
    });
  });

  describe('comma-separated integer lists', () => {
    it('defaults when unset or empty', () => {
      expect(validateEnv(without(fullConfig(), 'INGEST_TRANSIENT_BACKOFF_MS'))['INGEST_TRANSIENT_BACKOFF_MS']).toEqual([200, 1000, 5000]);
      expect(validateEnv({ ...fullConfig(), INGEST_TRANSIENT_BACKOFF_MS: '' })['INGEST_TRANSIENT_BACKOFF_MS']).toEqual([200, 1000, 5000]);
    });

    it('parses a custom list with whitespace', () => {
      expect(
        validateEnv({ ...fullConfig(), INGEST_TRANSIENT_BACKOFF_MS: '0, 10 ,20' })[
          'INGEST_TRANSIENT_BACKOFF_MS'
        ],
      ).toEqual([0, 10, 20]);
    });

    it.each(['200,,1000', '200,abc', '200,-1', '200,1.5'])('rejects %s', (value) => {
      expect(() =>
        validateEnv({ ...fullConfig(), INGEST_TRANSIENT_BACKOFF_MS: value }),
      ).toThrow(/INGEST_TRANSIENT_BACKOFF_MS must be a comma-separated list of integers/);
    });
  });

  describe('boolean and ratio settings', () => {
    it('parses booleans from strings and booleans', () => {
      expect(validateEnv({ ...fullConfig(), DB_BOOTSTRAP_CREATEDB: 'true' })['DB_BOOTSTRAP_CREATEDB']).toBe(true);
      expect(validateEnv({ ...fullConfig(), DB_BOOTSTRAP_CREATEDB: true })['DB_BOOTSTRAP_CREATEDB']).toBe(true);
      expect(validateEnv({ ...fullConfig(), DB_BOOTSTRAP_CREATEDB: 'false' })['DB_BOOTSTRAP_CREATEDB']).toBe(false);
      expect(validateEnv({ ...fullConfig(), DB_BOOTSTRAP_CREATEDB: false })['DB_BOOTSTRAP_CREATEDB']).toBe(false);
      expect(validateEnv({ ...fullConfig(), DB_BOOTSTRAP_CREATEDB: '' })['DB_BOOTSTRAP_CREATEDB']).toBe(false);
    });

    it('rejects any other boolean value', () => {
      expect(() => validateEnv({ ...fullConfig(), DB_BOOTSTRAP_CREATEDB: 'yes' })).toThrow(
        /DB_BOOTSTRAP_CREATEDB must be true or false/,
      );
    });

    it('defaults and accepts a ratio strictly between zero and one', () => {
      expect(validateEnv({ ...fullConfig(), REJECTION_STORE_ALERT_RATIO: '0.5' })['REJECTION_STORE_ALERT_RATIO']).toBe(0.5);
      expect(validateEnv({ ...fullConfig(), REJECTION_STORE_ALERT_RATIO: '' })['REJECTION_STORE_ALERT_RATIO']).toBe(0.8);
    });

    it.each(['0', '1', '-0.1', '1.1', 'abc'])('rejects the ratio %s', (value) => {
      expect(() =>
        validateEnv({ ...fullConfig(), REJECTION_STORE_ALERT_RATIO: value }),
      ).toThrow(/REJECTION_STORE_ALERT_RATIO must be greater than 0 and less than 1/);
    });
  });

  describe('backoff ranges', () => {
    it('rejects an AMQP reconnect maximum below the initial value', () => {
      expect(() =>
        validateEnv({
          ...fullConfig(),
          AMQP_RECONNECT_INITIAL_MS: '100',
          AMQP_RECONNECT_MAX_MS: '50',
        }),
      ).toThrow(/AMQP_RECONNECT maximum must be greater than or equal to its initial value/);
    });

    it('rejects a probe maximum below the initial value', () => {
      expect(() =>
        validateEnv({
          ...fullConfig(),
          INGEST_PROBE_INITIAL_MS: '100',
          INGEST_PROBE_MAX_MS: '50',
        }),
      ).toThrow(/INGEST_PROBE maximum must be greater than or equal to its initial value/);
    });
  });

  describe('M3 configuration', () => {
    const previousKey = Buffer.alloc(32, 2).toString('base64');

    it('accepts active plus previous cursor keys and the previous key ID', () => {
      const env = validateEnv({
        ...fullConfig(),
        AUDIT_CURSOR_PREVIOUS_HMAC_KEY: previousKey,
        AUDIT_CURSOR_PREVIOUS_KEY_ID: 'previous-1',
      });
      expect(env.AUDIT_CURSOR_PREVIOUS_KEY_ID).toBe('previous-1');
      expect(env.AUDIT_CURSOR_PREVIOUS_HMAC_KEY).toBe(previousKey);
    });

    it('rejects a non-string previous cursor setting', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), AUDIT_CURSOR_PREVIOUS_KEY_ID: 42 }),
      ).toThrow(/AUDIT_CURSOR_PREVIOUS_KEY_ID must be a non-empty string/);
    });

    it.each([
      ['missing', undefined],
      ['short', Buffer.alloc(31).toString('base64')],
      ['non-canonical', 'A'.repeat(32)],
    ])('rejects a %s cursor key', (_label, key) => {
      expect(() =>
        validateEnv({ ...fullConfig(), AUDIT_CURSOR_HMAC_KEY: key }),
      ).toThrow(/AUDIT_CURSOR_HMAC_KEY/);
    });

    it.each(['0', '-1', '1.5', String(86_401)])('rejects cursor TTL %s', (ttl) => {
      expect(() => validateEnv({ ...fullConfig(), AUDIT_CURSOR_TTL_SECONDS: ttl })).toThrow(
        /AUDIT_CURSOR_TTL_SECONDS/,
      );
    });

    it('accepts a valid HSTS switch and a global development scope', () => {
      const env = validateEnv({
        ...fullConfig(),
        ENABLE_HSTS: 'true',
        AUDIT_READ_SCOPE: 'global',
        AUDIT_SYNTHETIC_DATA_ONLY: 'true',
      });
      expect(env.ENABLE_HSTS).toBe(true);
      expect(env.AUDIT_READ_SCOPE).toBe('global');
    });

    it.each(['producer', 'GLOBAL', 42])('rejects AUDIT_READ_SCOPE %s', (scope) => {
      expect(() => validateEnv({ ...fullConfig(), AUDIT_READ_SCOPE: scope })).toThrow(
        /AUDIT_READ_SCOPE must be one of global, scoped/,
      );
    });

    it('requires AUDIT_READ_POLICY_FILE when AUDIT_READ_SCOPE=scoped', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), AUDIT_READ_SCOPE: 'scoped' }),
      ).toThrow(/AUDIT_READ_POLICY_FILE is required when AUDIT_READ_SCOPE=scoped/);
    });

    it.each(['realm', 'client'])('accepts the role source %s', (source) => {
      expect(
        validateEnv({ ...fullConfig(), KEYCLOAK_ROLE_SOURCE: source })['KEYCLOAK_ROLE_SOURCE'],
      ).toBe(source);
    });

    it('rejects an unknown role source and token type', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_ROLE_SOURCE: 'other' }),
      ).toThrow(/KEYCLOAK_ROLE_SOURCE must be one of realm, client/);
      expect(() => validateEnv({ ...fullConfig(), KEYCLOAK_TOKEN_TYPE: 'ID' })).toThrow(
        /KEYCLOAK_TOKEN_TYPE must be one of Bearer/,
      );
    });

    it('requires production OIDC string/enum/algorithm values', () => {
      expect(() => validateEnv(without(productionConfig(), 'KEYCLOAK_CLIENT_ID'))).toThrow(
        /KEYCLOAK_CLIENT_ID is required in production/,
      );
      expect(() => validateEnv(without(productionConfig(), 'KEYCLOAK_ROLE_SOURCE'))).toThrow(
        /KEYCLOAK_ROLE_SOURCE is required in production/,
      );
      expect(() => validateEnv(without(productionConfig(), 'KEYCLOAK_ALLOWED_ALGORITHMS'))).toThrow(
        /KEYCLOAK_ALLOWED_ALGORITHMS is required in production/,
      );
    });

    it('rejects malformed and non-HTTP issuer URLs', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_ISSUER_URL: 'not a url' }),
      ).toThrow(/KEYCLOAK_ISSUER_URL must be a valid URL/);
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_ISSUER_URL: 'ftp://127.0.0.1/realms/x' }),
      ).toThrow(/KEYCLOAK_ISSUER_URL must be an HTTP or HTTPS URL/);
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_ISSUER_URL: 'http://[::1' }),
      ).toThrow(/KEYCLOAK_ISSUER_URL must be a valid URL/);
    });

    it('requires HTTPS for the issuer and explicit JWKS outside development/test', () => {
      expect(() =>
        validateEnv({ ...productionConfig(), KEYCLOAK_ISSUER_URL: 'http://sso.ops.internal' }),
      ).toThrow(/KEYCLOAK_ISSUER_URL must use HTTPS/);
      expect(() =>
        validateEnv({ ...productionConfig(), KEYCLOAK_JWKS_URI: 'http://sso.ops.internal' }),
      ).toThrow(/KEYCLOAK_JWKS_URI must use HTTPS/);
    });

    it('rejects malformed and non-HTTP explicit JWKS URLs', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_JWKS_URI: 'not a url' }),
      ).toThrow(/KEYCLOAK_JWKS_URI must be a valid URL/);
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_JWKS_URI: 'ftp://127.0.0.1/jwks' }),
      ).toThrow(/KEYCLOAK_JWKS_URI must be an HTTP or HTTPS URL/);
    });

    it('rejects empty algorithm entries and dangerous algorithms', () => {
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_ALLOWED_ALGORITHMS: 'RS256,,ES256' }),
      ).toThrow(/KEYCLOAK_ALLOWED_ALGORITHMS must be a comma-separated algorithm list/);
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_ALLOWED_ALGORITHMS: 'RS256,HS256' }),
      ).toThrow(/contains an unsupported or dangerous algorithm: HS256/);
      expect(() =>
        validateEnv({ ...fullConfig(), KEYCLOAK_ALLOWED_ALGORITHMS: 'none' }),
      ).toThrow(/contains an unsupported or dangerous algorithm: none/);
    });

    it('rejects a visibility lag that is not strictly greater than the transaction timeout', () => {
      expect(() =>
        validateEnv({
          ...fullConfig(),
          INGEST_VISIBILITY_LAG_SECONDS: '25',
          INGEST_TRANSACTION_TIMEOUT_MS: '25000',
        }),
      ).toThrow(/strictly greater/);
    });
  });

  describe('production fail-closed guards', () => {
    it('refuses global or unset AUDIT_READ_SCOPE in production', () => {
      expect(() =>
        validateEnv(productionConfig({ AUDIT_READ_SCOPE: 'global' })),
      ).toThrow(/requires AUDIT_READ_SCOPE=scoped/);
      expect(() =>
        validateEnv(without(productionConfig(), 'AUDIT_READ_SCOPE')),
      ).toThrow(/requires AUDIT_READ_SCOPE=scoped/);
    });

    it('rejects a production quorum group size below three via the M2 guard', () => {
      const env = validateEnv({
        ...fullConfig(),
        RABBITMQ_QUORUM_GROUP_SIZE: '1',
      });
      expect(() =>
        assertM2ProductionGuards({
          ...env,
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'production',
          AMQP_CONSUMER_USER: 'audit-consumer-prod',
        }),
      ).toThrow(/RABBITMQ_QUORUM_GROUP_SIZE must be an odd integer >= 3/);
    });

    it('rejects invalid staging quorum group sizes (even) and allows 1 or odd >= 3', () => {
      const env = validateEnv(fullConfig());
      expect(() =>
        assertM2ProductionGuards({
          ...env,
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'staging',
          RABBITMQ_QUORUM_GROUP_SIZE: 2,
          AMQP_CONSUMER_USER: 'audit-consumer-staging',
        }),
      ).toThrow(/staging RABBITMQ_QUORUM_GROUP_SIZE must be 1 or an odd integer >= 3/);

      expect(() =>
        assertM2ProductionGuards({
          ...env,
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'staging',
          RABBITMQ_QUORUM_GROUP_SIZE: 1,
          AMQP_CONSUMER_USER: 'audit-consumer-staging',
        }),
      ).not.toThrow();

      expect(() =>
        assertM2ProductionGuards({
          ...env,
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'staging',
          RABBITMQ_QUORUM_GROUP_SIZE: 3,
          AMQP_CONSUMER_USER: 'audit-consumer-staging',
        }),
      ).not.toThrow();
    });

    it('rejects an even production quorum group size via the M2 guard', () => {
      const env = validateEnv(fullConfig());
      expect(() =>
        assertM2ProductionGuards({
          ...env,
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'production',
          RABBITMQ_QUORUM_GROUP_SIZE: 4,
          AMQP_CONSUMER_USER: 'audit-consumer-prod',
        }),
      ).toThrow(/RABBITMQ_QUORUM_GROUP_SIZE must be an odd integer >= 3/);
    });

    it('rejects the development CREATEDB bootstrap privilege via the M2 guard', () => {
      const env = validateEnv(fullConfig());
      expect(() =>
        assertM2ProductionGuards({
          ...env,
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'production',
          RABBITMQ_QUORUM_GROUP_SIZE: 3,
          DB_BOOTSTRAP_CREATEDB: true,
          AMQP_CONSUMER_USER: 'audit-consumer-prod',
        }),
      ).toThrow(/development CREATEDB bootstrap privilege is refused/);
    });

    it.each(['audit-consumer-dev', 'pilot-dev', 'change_me_consumer', 'local-dev-consumer'])(
      'rejects development/placeholder AMQP_CONSUMER_USER %s in production',
      (consumerUser) => {
        const env = validateEnv(fullConfig());
        expect(() =>
          assertM2ProductionGuards({
            ...env,
            NODE_ENV: 'production',
            DEPLOYMENT_ENVIRONMENT: 'production',
            RABBITMQ_QUORUM_GROUP_SIZE: 3,
            AMQP_CONSUMER_USER: consumerUser,
          }),
        ).toThrow(/development or placeholder AMQP_CONSUMER_USER is not permitted/);
      },
    );

    it.each([
      'RABBITMQ_MAX_LENGTH',
      'RABBITMQ_MAX_LENGTH_BYTES',
      'REJECTION_STORE_MAX_ROWS',
      'REJECTION_STORE_MAX_BYTES',
      'REJECTION_STORE_WRITE_RATE_PER_SECOND',
    ])('requires %s in production because it has only a development default', (key) => {
      expect(() => validateEnv(without(productionConfig(), key))).toThrow(
        new RegExp(`${key} is required`),
      );
    });

    it.each(PRODUCTION_SECURITY_NUMERIC_KEYS)(
      'requires the M3 security numeric %s explicitly in production',
      (key) => {
        expect(() =>
          assertExplicitProductionSettings(without(productionConfig(), key), 'production'),
        ).toThrow(new RegExp(`${key} is required in production`));
      },
    );

    it('does not require explicit production numerics outside production', () => {
      expect(() => assertExplicitProductionSettings({}, 'development')).not.toThrow();
    });
  });
});

describe('Compose runtime JWKS startup assertion (task 5.2)', () => {
  it.each([
    ['an unset', undefined],
    ['an empty', ''],
  ])(
    'rejects a Compose start with %s KEYCLOAK_JWKS_URI even when AUDIT_READ_SCOPE is unset',
    (_label, jwksUri) => {
      const config = composeRuntimeConfig({ KEYCLOAK_JWKS_URI: jwksUri });
      expect(config['AUDIT_READ_SCOPE']).toBeUndefined();
      expect(() => validateEnv(config)).toThrow(
        /KEYCLOAK_JWKS_URI is required for the Compose development profile; discovery inside the API container is prohibited/,
      );
    },
  );

  it('rejects a missing Compose JWKS when AUDIT_READ_SCOPE is an empty string', () => {
    expect(() => validateEnv(composeRuntimeConfig({ AUDIT_READ_SCOPE: '' }))).toThrow(
      /KEYCLOAK_JWKS_URI is required for the Compose development profile/,
    );
  });

  it('rejects a missing Compose JWKS before the global audit-read policy, regardless of scope', () => {
    expect(() =>
      validateEnv({
        ...composeRuntimeConfig(),
        AUDIT_READ_SCOPE: 'global',
        AUDIT_SYNTHETIC_DATA_ONLY: 'true',
      }),
    ).toThrow(/KEYCLOAK_JWKS_URI is required for the Compose development profile/);
  });

  it('does not echo Compose credentials or endpoints in a missing-JWKS error', () => {
    try {
      validateEnv(composeRuntimeConfig());
      throw new Error('expected rejection');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toMatch(/KEYCLOAK_JWKS_URI is required/);
      expect(message).not.toContain('app_password');
      expect(message).not.toContain('consumer_password');
      expect(message).not.toContain('postgres:5432');
      expect(message).not.toContain('rabbitmq:5672');
    }
  });

  it('accepts the exact internal Compose JWKS', () => {
    const env = validateEnv(
      composeRuntimeConfig({ KEYCLOAK_JWKS_URI: INTERNAL_COMPOSE_JWKS_URI }),
    );
    expect(env.KEYCLOAK_JWKS_URI).toBe(INTERNAL_COMPOSE_JWKS_URI);
  });

  it('rejects a non-exact JWKS for the Compose endpoint profile', () => {
    expect(() =>
      validateEnv(composeRuntimeConfig({ KEYCLOAK_JWKS_URI: 'http://127.0.0.1:8180/jwks' })),
    ).toThrow(/KEYCLOAK_JWKS_URI must be the exact internal Compose JWKS endpoint/);
  });

  it('keeps host development discovery when KEYCLOAK_JWKS_URI is undefined', () => {
    const env = validateEnv(fullConfig());
    expect(env.KEYCLOAK_JWKS_URI).toBeUndefined();
  });

  it('does not apply the Compose assertion outside NODE_ENV=development', () => {
    const env = validateEnv({ ...composeRuntimeConfig(), NODE_ENV: 'test' });
    expect(env.KEYCLOAK_JWKS_URI).toBeUndefined();
  });
});

describe('workload-specific env validators (validateApiEnv / validateConsumerEnv)', () => {
  it('validates an API-only environment without broker or consumer-only settings', () => {
    const apiDev = validateApiEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/audit_logs',
      AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
    });
    expect(apiDev.HOST).toBe('127.0.0.1');
    expect('AMQP_CONSUMER_URL' in apiDev).toBe(false);

    const apiDevWithoutAmqp = validateApiEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/audit_logs',
      AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
      AUDIT_READ_SCOPE: 'global',
      AUDIT_SYNTHETIC_DATA_ONLY: 'true',
      KEYCLOAK_ISSUER_URL: 'http://127.0.0.1:8180/realms/audit-dev',
    });
    expect(apiDevWithoutAmqp.AUDIT_READ_SCOPE).toBe('global');

    const apiDevWithGlobalAndAmqp = validateApiEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/audit_logs',
      AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@127.0.0.1:5672',
      AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
      AUDIT_READ_SCOPE: 'global',
      AUDIT_SYNTHETIC_DATA_ONLY: 'true',
      KEYCLOAK_ISSUER_URL: 'http://127.0.0.1:8180/realms/audit-dev',
    });
    expect(apiDevWithGlobalAndAmqp.AUDIT_READ_SCOPE).toBe('global');

    const apiStaging = validateApiEnv({
      NODE_ENV: 'production',
      DEPLOYMENT_ENVIRONMENT: 'staging',
      DATABASE_URL: 'postgresql://audit_app:p@db.ops.internal:5432/audit_logs',
      KEYCLOAK_ISSUER_URL: 'https://sso.ops.internal/realms/staging',
      KEYCLOAK_CLIENT_ID: 'audit-console-staging',
      KEYCLOAK_AUDIENCE: 'audit-api-staging',
      KEYCLOAK_ROLE_SOURCE: 'realm',
      KEYCLOAK_AUDIT_READ_ROLE: 'audit.pilot.read',
      KEYCLOAK_TOKEN_TYPE: 'Bearer',
      KEYCLOAK_HTTP_TIMEOUT_MS: '5000',
      KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS: '300',
      KEYCLOAK_CLOCK_TOLERANCE_SECONDS: '10',
      KEYCLOAK_ALLOWED_ALGORITHMS: 'RS256',
      AUDIT_READ_SCOPE: 'scoped',
      AUDIT_READ_POLICY_FILE: '/etc/audit/read-policy.json',
      AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      AUDIT_CURSOR_ACTIVE_KEY_ID: 'staging-key-1',
      AUDIT_CURSOR_TTL_SECONDS: '900',
      QUERY_RATE_LIMIT_WINDOW_SECONDS: '60',
      QUERY_RATE_LIMIT_MAX_REQUESTS: '120',
      QUERY_RATE_LIMIT_MAX_KEYS: '10000',
      BATCH_STALE_AFTER_SECONDS: '3600',
      INGEST_VISIBILITY_LAG_SECONDS: '30',
      INGEST_TRANSACTION_TIMEOUT_MS: '25000',
    });
    expect(apiStaging.DEPLOYMENT_ENVIRONMENT).toBe('staging');
    expect('AMQP_CONSUMER_URL' in apiStaging).toBe(false);

    expect(() =>
      validateApiEnv({
        ...productionConfig(),
        DB_BOOTSTRAP_CREATEDB: 'true',
      }),
    ).toThrow(/development CREATEDB bootstrap privilege is refused/);
  });

  it('validates a Consumer-only environment without OIDC, cursor, or query settings', () => {
    const consumerDev = validateConsumerEnv({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/audit_logs',
      AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@127.0.0.1:5672',
      RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
    });
    expect(consumerDev.AMQP_CONSUMER_USER).toBe('audit-consumer-dev');
    expect('AUDIT_CURSOR_HMAC_KEY' in consumerDev).toBe(false);

    const consumerStaging = validateConsumerEnv({
      NODE_ENV: 'production',
      DEPLOYMENT_ENVIRONMENT: 'staging',
      DATABASE_URL: 'postgresql://audit_app:p@db.ops.internal:5432/audit_logs',
      AMQP_CONSUMER_USER: 'audit-consumer-staging',
      AMQP_CONSUMER_URL: 'amqps://audit-consumer-staging:p@broker.ops.internal:5671',
      RABBITMQ_QUORUM_GROUP_SIZE: '1',
      RABBITMQ_MAX_LENGTH: '100000',
      RABBITMQ_MAX_LENGTH_BYTES: '104857600',
      RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
      PRODUCER_REGISTRY_FILE: '/etc/audit/producer-registry.json',
      REJECTION_STORE_MAX_ROWS: '1000',
      REJECTION_STORE_MAX_BYTES: '67108864',
      REJECTION_STORE_WRITE_RATE_PER_SECOND: '20',
      INGEST_VISIBILITY_LAG_SECONDS: '30',
      INGEST_TRANSACTION_TIMEOUT_MS: '25000',
    });
    expect(consumerStaging.DEPLOYMENT_ENVIRONMENT).toBe('staging');
    expect('KEYCLOAK_ISSUER_URL' in consumerStaging).toBe(false);

    expect(() =>
      validateConsumerEnv({
        NODE_ENV: 'production',
        DEPLOYMENT_ENVIRONMENT: 'staging',
        DATABASE_URL: 'postgresql://audit_app:p@db.ops.internal:5432/audit_logs',
        AMQP_CONSUMER_USER: 'audit-consumer-staging',
        AMQP_CONSUMER_URL: 'amqps://audit-consumer-staging:p@broker.ops.internal:5671',
        RABBITMQ_QUORUM_GROUP_SIZE: '1',
        RABBITMQ_MAX_LENGTH: '100000',
        RABBITMQ_MAX_LENGTH_BYTES: '104857600',
        RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
        PRODUCER_REGISTRY_FILE: 'config/producer-registry.staging.example.json',
        REJECTION_STORE_MAX_ROWS: '1000',
        REJECTION_STORE_MAX_BYTES: '67108864',
        REJECTION_STORE_WRITE_RATE_PER_SECOND: '20',
        INGEST_VISIBILITY_LAG_SECONDS: '30',
        INGEST_TRANSACTION_TIMEOUT_MS: '25000',
      }),
    ).toThrow(/PRODUCER_REGISTRY_FILE must be a non-placeholder path/);
  });
});
