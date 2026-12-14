import { describe, expect, it } from 'vitest';
import { buildBrokerOperatorConfig } from './config.js';

function env(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'development',
    RABBITMQ_DEFAULT_USER: 'audit',
    RABBITMQ_DEFAULT_PASS: 'audit-password',
    AMQP_BOOTSTRAP_URL: 'amqp://audit-bootstrap:bootstrap-password@127.0.0.1:5672',
    AMQP_PRODUCER_URL: 'amqp://audit-producer-dev:producer-password@127.0.0.1:5672',
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:consumer-password@127.0.0.1:5672',
    RABBITMQ_POLICY_MANAGER_USER: 'audit-policy-manager',
    RABBITMQ_POLICY_MANAGER_PASSWORD: 'policy-manager-password',
    ...overrides,
  };
}

describe('buildBrokerOperatorConfig', () => {
  it('builds development defaults from the operator environment', () => {
    const result = buildBrokerOperatorConfig(env());

    expect(result.nodeEnv).toBe('development');
    expect(result.managementUrl).toBe('http://127.0.0.1:15672');
    expect(result.adminCredentials).toEqual({
      username: 'audit',
      password: 'audit-password',
    });
    expect(result.config).toMatchObject({
      vhost: '/',
      exchange: 'audit.events',
      queue: 'audit.events.ingest',
      routingKey: 'audit.event.v1',
      dlx: 'audit.events.dlx',
      dlq: 'audit.events.dlq',
      dlqRoutingKey: 'audit.event.v1.dlq',
      quorumGroupSize: 1,
      deliveryLimit: 20,
      maxLength: 100000,
      maxLengthBytes: 104857600,
      bootstrapAccount: {
        username: 'audit-bootstrap',
        password: 'bootstrap-password',
        tags: 'administrator',
      },
      policyManagerAccount: {
        username: 'audit-policy-manager',
        password: 'policy-manager-password',
        tags: 'policymaker',
      },
      producerAccount: {
        username: 'audit-producer-dev',
        password: 'producer-password',
        tags: '',
      },
      consumerAccount: {
        username: 'audit-consumer-dev',
        password: 'consumer-password',
        tags: '',
      },
    });
  });

  it('accepts explicit topology, vhost and numeric settings', () => {
    const result = buildBrokerOperatorConfig(
      env({
        NODE_ENV: 'test',
        RABBITMQ_MANAGEMENT_URL: 'http://mgmt:15672',
        RABBITMQ_VHOST: 'audit',
        RABBITMQ_EVENT_EXCHANGE: 'x',
        RABBITMQ_EVENT_QUEUE: 'q',
        RABBITMQ_ROUTING_KEY: 'rk',
        RABBITMQ_DLX: 'dlx',
        RABBITMQ_DLQ: 'dlq',
        RABBITMQ_DLQ_ROUTING_KEY: 'dlq-rk',
        RABBITMQ_QUORUM_GROUP_SIZE: '3',
        RABBITMQ_DELIVERY_LIMIT: '5',
        RABBITMQ_MAX_LENGTH: '10',
        RABBITMQ_MAX_LENGTH_BYTES: '20',
      }),
    );

    expect(result.nodeEnv).toBe('test');
    expect(result.managementUrl).toBe('http://mgmt:15672');
    expect(result.config).toMatchObject({
      deploymentEnvironment: 'development',
      vhost: 'audit',
      exchange: 'x',
      queue: 'q',
      routingKey: 'rk',
      dlx: 'dlx',
      dlq: 'dlq',
      dlqRoutingKey: 'dlq-rk',
      quorumGroupSize: 3,
      deliveryLimit: 5,
      maxLength: 10,
      maxLengthBytes: 20,
    });
  });

  it.each([
    'RABBITMQ_DEFAULT_USER',
    'RABBITMQ_DEFAULT_PASS',
    'AMQP_BOOTSTRAP_URL',
    'AMQP_PRODUCER_URL',
    'AMQP_CONSUMER_URL',
    'RABBITMQ_POLICY_MANAGER_USER',
    'RABBITMQ_POLICY_MANAGER_PASSWORD',
  ])('requires %s', (key) => {
    expect(() => buildBrokerOperatorConfig(env({ [key]: '' }))).toThrow(
      new RegExp(`${key} is required`),
    );
  });

  it.each(['0', '-1', '1.5', 'abc'])('rejects the numeric value %s', (value) => {
    expect(() => buildBrokerOperatorConfig(env({ RABBITMQ_DELIVERY_LIMIT: value }))).toThrow(
      /RABBITMQ_DELIVERY_LIMIT must be an integer >= 1/,
    );
  });

  it('requires an explicit NODE_ENV and rejects an unknown environment', () => {
    expect(() => buildBrokerOperatorConfig(env({ NODE_ENV: undefined }))).toThrow(
      /NODE_ENV must be explicitly/,
    );
    expect(() => buildBrokerOperatorConfig(env({ NODE_ENV: '' }))).toThrow(
      /NODE_ENV must be explicitly/,
    );
    expect(() => buildBrokerOperatorConfig(env({ NODE_ENV: 'staging' }))).toThrow(
      /NODE_ENV must be/,
    );
  });

  it('supports staging/production deploymentEnvironment and refuses development defaults when NODE_ENV=production', () => {
    const result = buildBrokerOperatorConfig(
      env({
        NODE_ENV: 'production',
        DEPLOYMENT_ENVIRONMENT: 'staging',
        AMQP_PRODUCER_USER: 'audit-producer-staging',
        AMQP_CONSUMER_USER: 'audit-consumer-staging',
        AMQP_PRODUCER_URL: 'amqp://audit-producer-staging:p@127.0.0.1:5672',
        AMQP_CONSUMER_URL: 'amqp://audit-consumer-staging:p@127.0.0.1:5672',
      }),
    );
    expect(result.config.deploymentEnvironment).toBe('staging');
    expect(result.config.producerAccount.username).toBe('audit-producer-staging');
    expect(result.config.consumerAccount.username).toBe('audit-consumer-staging');

    expect(() => buildBrokerOperatorConfig(env({ NODE_ENV: 'production' }))).toThrow(
      /DEPLOYMENT_ENVIRONMENT is required when NODE_ENV=production/,
    );
    expect(() =>
      buildBrokerOperatorConfig(env({ NODE_ENV: 'production', DEPLOYMENT_ENVIRONMENT: 'development' })),
    ).toThrow(/DEPLOYMENT_ENVIRONMENT=development is refused when NODE_ENV=production/);
    expect(() =>
      buildBrokerOperatorConfig(
        env({ NODE_ENV: 'production', DEPLOYMENT_ENVIRONMENT: 'production' }),
      ),
    ).toThrow(/AMQP_PRODUCER_USER is required when NODE_ENV=production/);
    expect(() =>
      buildBrokerOperatorConfig(
        env({
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'production',
          AMQP_PRODUCER_USER: 'audit-producer-dev',
        }),
      ),
    ).toThrow(/development or placeholder AMQP_PRODUCER_USER is not permitted/);
    expect(() =>
      buildBrokerOperatorConfig(
        env({
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'production',
          AMQP_PRODUCER_USER: 'audit-producer-prod',
        }),
      ),
    ).toThrow(/AMQP_CONSUMER_USER is required when NODE_ENV=production/);
    expect(() =>
      buildBrokerOperatorConfig(
        env({
          NODE_ENV: 'production',
          DEPLOYMENT_ENVIRONMENT: 'production',
          AMQP_PRODUCER_USER: 'audit-producer-prod',
          AMQP_CONSUMER_USER: 'audit-consumer-dev',
        }),
      ),
    ).toThrow(/development or placeholder AMQP_CONSUMER_USER is not permitted/);

    expect(() =>
      buildBrokerOperatorConfig(env({ DEPLOYMENT_ENVIRONMENT: 'qa' })),
    ).toThrow(/DEPLOYMENT_ENVIRONMENT must be one of/);
  });
});
