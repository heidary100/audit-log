/**
 * C-13 / O7 development-realm and production fail-closed guards; the M2 T1
 * guard is tested independently in env.validation.spec.ts.
 */
import { describe, expect, it } from 'vitest';
import { validateEnv, type AppEnv } from '../config/env.validation.js';
import {
  PRODUCTION_SECURITY_NUMERIC_KEYS,
  assertExplicitProductionSettings,
  assertM3ProductionGuards,
} from './oidc-config-guards.js';

function baseEnv(overrides: Record<string, unknown> = {}): AppEnv {
  return validateEnv({
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/audit_logs',
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@127.0.0.1:5672',
    RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
    AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
    ...overrides,
  });
}

function productionEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
    ...baseEnv(),
    NODE_ENV: 'production',
    DEPLOYMENT_ENVIRONMENT: 'production',
    KEYCLOAK_ISSUER_URL: 'https://sso.ops.internal/realms/operations',
    KEYCLOAK_CLIENT_ID: 'audit-ops-client',
    KEYCLOAK_AUDIENCE: 'audit-ops-client',
    KEYCLOAK_AUDIT_READ_ROLE: 'ops.audit',
    KEYCLOAK_JWKS_URI: 'https://sso.ops.internal/jwks',
    DATABASE_URL: 'postgresql://audit_app:p@db.ops.internal:5432/audit_logs',
    AMQP_CONSUMER_USER: 'audit-consumer-prod',
    AMQP_CONSUMER_URL: 'amqps://audit-consumer-prod:p@broker.ops.internal:5671',
    AUDIT_READ_SCOPE: 'scoped',
    AUDIT_READ_POLICY_FILE: '/etc/audit/read-policy.json',
    PRODUCER_REGISTRY_FILE: '/etc/audit/producer-registry.json',
    ...overrides,
  };
}

describe('assertM3ProductionGuards', () => {
  it('does nothing outside production', () => {
    expect(() => assertM3ProductionGuards(baseEnv())).not.toThrow();
  });

  it.each([
    ['a loopback issuer', { KEYCLOAK_ISSUER_URL: 'http://127.0.0.1:8180/realms/audit-dev' }],
    ['an example.invalid issuer', { KEYCLOAK_ISSUER_URL: 'https://sso.example.invalid/realms/x' }],
    ['a change_me value', { KEYCLOAK_CLIENT_ID: 'change_me_client' }],
    ['a local-dev value', { KEYCLOAK_AUDIENCE: 'local-dev-audience' }],
    ['a loopback database', { DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/x' }],
    ['a loopback broker', { AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@localhost:5672' }],
    ['a loopback explicit JWKS', { KEYCLOAK_JWKS_URI: 'http://127.0.0.1:8180/jwks' }],
  ])('refuses %s in production', (_label, overrides) => {
    expect(() => assertM3ProductionGuards(productionEnv(overrides as Partial<AppEnv>))).toThrow(
      /development or placeholder value when NODE_ENV=production/,
    );
  });

  it('refuses the development realm in production', () => {
    expect(() =>
      assertM3ProductionGuards(
        productionEnv({ KEYCLOAK_ISSUER_URL: 'https://sso.ops.internal/realms/audit-dev' }),
      ),
    ).toThrow(/development realm audit-dev is refused/);
  });

  it.each([
    ['client', { KEYCLOAK_CLIENT_ID: 'audit-service' }],
    ['audience', { KEYCLOAK_AUDIENCE: 'audit-service' }],
    ['role', { KEYCLOAK_AUDIT_READ_ROLE: 'audit.read' }],
  ])('refuses the development %s value in production', (_label, overrides) => {
    expect(() => assertM3ProductionGuards(productionEnv(overrides as Partial<AppEnv>))).toThrow(
      /development OIDC client\/role values/,
    );
  });

  it('allows valid scoped production config and refuses global, unset, or placeholder read policy', () => {
    expect(() => assertM3ProductionGuards(productionEnv())).not.toThrow();
    expect(() =>
      assertM3ProductionGuards(productionEnv({ KEYCLOAK_JWKS_URI: undefined })),
    ).not.toThrow();
    expect(() =>
      assertM3ProductionGuards(productionEnv({ AUDIT_READ_SCOPE: 'global' })),
    ).toThrow(/requires AUDIT_READ_SCOPE=scoped/);
    expect(() =>
      assertM3ProductionGuards(productionEnv({ AUDIT_READ_SCOPE: undefined })),
    ).toThrow(/requires AUDIT_READ_SCOPE=scoped/);
    expect(() =>
      assertM3ProductionGuards(productionEnv({ AUDIT_READ_POLICY_FILE: undefined })),
    ).toThrow(/AUDIT_READ_POLICY_FILE must be a non-placeholder path/);
    expect(() =>
      assertM3ProductionGuards(
        productionEnv({ AUDIT_READ_POLICY_FILE: 'config/audit-read-policy.example.json' }),
      ),
    ).toThrow(/AUDIT_READ_POLICY_FILE must be a non-placeholder path/);
    expect(() =>
      assertM3ProductionGuards(
        productionEnv({ PRODUCER_REGISTRY_FILE: 'config/producer-registry.staging.example.json' }),
      ),
    ).toThrow(/PRODUCER_REGISTRY_FILE must be a non-placeholder path/);
    expect(() =>
      assertM3ProductionGuards(
        productionEnv({ PRODUCER_REGISTRY_FILE: '/etc/audit/local-dev-registry.json' }),
      ),
    ).toThrow(/PRODUCER_REGISTRY_FILE must be a non-placeholder path/);
  });

  it('treats a schemeless example.invalid value as a placeholder', () => {
    expect(() =>
      assertM3ProductionGuards(productionEnv({ KEYCLOAK_CLIENT_ID: 'example.invalid' })),
    ).toThrow(/development or placeholder value/);
  });

  it('accepts a non-placeholder non-URL issuer only up to later validation', () => {
    expect(() =>
      assertM3ProductionGuards(productionEnv({ KEYCLOAK_ISSUER_URL: 'not-a-url' })),
    ).not.toThrow();
  });
});

describe('assertExplicitProductionSettings', () => {
  it('does nothing outside production', () => {
    expect(() => assertExplicitProductionSettings({}, 'test')).not.toThrow();
  });

  it.each(PRODUCTION_SECURITY_NUMERIC_KEYS)('requires %s in production', (key) => {
    const complete: Record<string, string> = {};
    for (const current of PRODUCTION_SECURITY_NUMERIC_KEYS) {
      complete[current] = '1';
    }
    const missing = { ...complete };
    delete missing[key];
    expect(() => assertExplicitProductionSettings(missing, 'production')).toThrow(
      new RegExp(`${key} is required in production`),
    );
    expect(() =>
      assertExplicitProductionSettings({ ...complete, [key]: '' }, 'production'),
    ).toThrow(new RegExp(`${key} is required in production`));
  });

  it('accepts a complete explicit production config', () => {
    const config: Record<string, string> = {};
    for (const key of PRODUCTION_SECURITY_NUMERIC_KEYS) {
      config[key] = '1';
    }
    expect(() => assertExplicitProductionSettings(config, 'production')).not.toThrow();
  });
});
