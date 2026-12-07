import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RUNTIME_OPERATOR_ONLY_KEYS,
  validateEnv,
  type AppEnv,
} from './env.validation.js';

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
  };
}

function without(config: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...config };
  delete copy[key];
  return copy;
}

function productionConfig(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...fullConfig(),
    NODE_ENV: 'production',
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
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit_app:app_password@127.0.0.1:5433/audit_logs',
      AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:consumer_password@127.0.0.1:5672',
      AMQP_PREFETCH: 10,
      AMQP_RECONNECT_INITIAL_MS: 1000,
      AMQP_RECONNECT_MAX_MS: 30000,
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

  it('defaults NODE_ENV to development when unset or empty', () => {
    expect(validateEnv(without(fullConfig(), 'NODE_ENV'))['NODE_ENV']).toBe('development');
    expect(validateEnv({ ...fullConfig(), NODE_ENV: '' })['NODE_ENV']).toBe('development');
  });

  it.each(['development', 'test'])('accepts the allowlisted NODE_ENV %s', (nodeEnv) => {
    expect(validateEnv({ ...fullConfig(), NODE_ENV: nodeEnv })['NODE_ENV']).toBe(nodeEnv);
  });

  it('recognizes production as an allowlisted NODE_ENV but fails closed', () => {
    expect(() => validateEnv(productionConfig())).toThrow(
      /development broker account audit-consumer-dev is not permitted/,
    );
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

  describe('production fail-closed guards', () => {
    it('rejects a quorum group size below three', () => {
      expect(() =>
        validateEnv(productionConfig({ RABBITMQ_QUORUM_GROUP_SIZE: '1' })),
      ).toThrow(/RABBITMQ_QUORUM_GROUP_SIZE must be an odd integer >= 3/);
    });

    it('rejects an even quorum group size', () => {
      expect(() =>
        validateEnv(productionConfig({ RABBITMQ_QUORUM_GROUP_SIZE: '4' })),
      ).toThrow(/RABBITMQ_QUORUM_GROUP_SIZE must be an odd integer >= 3/);
    });

    it('rejects the development CREATEDB bootstrap privilege', () => {
      expect(() =>
        validateEnv(productionConfig({ DB_BOOTSTRAP_CREATEDB: 'true' })),
      ).toThrow(/development CREATEDB bootstrap privilege is refused/);
    });

    it('rejects the development broker account because T1 is not implemented', () => {
      expect(() => validateEnv(productionConfig())).toThrow(
        /development broker account audit-consumer-dev is not permitted/,
      );
    });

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
  });
});
