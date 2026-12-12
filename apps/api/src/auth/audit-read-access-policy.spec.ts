/**
 * C-11 development-only global access policy tests (O1 remains open).
 */
import { describe, expect, it } from 'vitest';
import { validateEnv, type AppEnv } from '../config/env.validation.js';
import { INTERNAL_COMPOSE_JWKS_URI } from '../config/development-endpoint-allowlist.js';
import { assertAuditReadAccessPolicy, isLoopbackHost } from './audit-read-access-policy.js';

function globalDevelopmentEnv(overrides: Record<string, unknown> = {}): AppEnv {
  return validateEnv({
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://audit_app:p@127.0.0.1:5433/audit_logs',
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@127.0.0.1:5672',
    RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
    AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
    AUDIT_READ_SCOPE: 'global',
    AUDIT_SYNTHETIC_DATA_ONLY: 'true',
    KEYCLOAK_ISSUER_URL: 'http://127.0.0.1:8180/realms/audit-dev',
    ...overrides,
  });
}

function composeDevelopmentEnv(overrides: Record<string, unknown> = {}): AppEnv {
  return globalDevelopmentEnv({
    DATABASE_URL: 'postgresql://audit_app:p@postgres:5432/audit_logs?schema=public',
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@rabbitmq:5672/',
    KEYCLOAK_JWKS_URI: INTERNAL_COMPOSE_JWKS_URI,
    ...overrides,
  });
}

describe('isLoopbackHost', () => {
  it.each(['127.0.0.1', '::1', '[::1]', 'localhost'])('accepts %s', (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });

  it.each(['192.0.2.10', 'example.invalid', '0.0.0.0'])('rejects %s', (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });
});

describe('assertAuditReadAccessPolicy', () => {
  it('does nothing when no global scope is configured', () => {
    const env = globalDevelopmentEnv({ AUDIT_READ_SCOPE: undefined });
    expect(() => assertAuditReadAccessPolicy(env)).not.toThrow();
  });

  it('accepts development global access with loopback infrastructure and synthetic data', () => {
    expect(() => assertAuditReadAccessPolicy(globalDevelopmentEnv())).not.toThrow();
  });

  it('accepts the exact Compose endpoint profile', () => {
    expect(() => assertAuditReadAccessPolicy(composeDevelopmentEnv())).not.toThrow();
  });

  it('does not apply endpoint validation when no global scope is configured', () => {
    expect(() =>
      assertAuditReadAccessPolicy(
        composeDevelopmentEnv({ AUDIT_READ_SCOPE: undefined }),
      ),
    ).not.toThrow();
  });

  it('rejects a mixed Compose database with a host broker', () => {
    expect(() =>
      assertAuditReadAccessPolicy(
        composeDevelopmentEnv({
          AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@127.0.0.1:5672',
        }),
      ),
    ).toThrow(/one consistent development endpoint profile/);
  });

  it('requires the internal JWKS endpoint in the Compose profile', () => {
    // validateEnv now rejects a missing Compose JWKS earlier (startup
    // assertion, task 5.2); the policy check remains defense in depth.
    expect(() =>
      assertAuditReadAccessPolicy({
        ...composeDevelopmentEnv(),
        KEYCLOAK_JWKS_URI: undefined,
      }),
    ).toThrow(/approved internal JWKS endpoint/);
  });

  it('rejects a host JWKS endpoint in the Compose profile', () => {
    expect(() =>
      assertAuditReadAccessPolicy({
        ...composeDevelopmentEnv(),
        KEYCLOAK_JWKS_URI: 'http://127.0.0.1:8180/jwks',
      }),
    ).toThrow(/approved internal JWKS endpoint/);
  });

  it('does not expose the Compose profile in production', () => {
    const env = composeDevelopmentEnv();
    expect(() =>
      assertAuditReadAccessPolicy({ ...env, NODE_ENV: 'production' }),
    ).toThrow(/requires NODE_ENV=development/);
  });

  it('keeps the allowlist code-defined when unknown environment keys are supplied', () => {
    const env = globalDevelopmentEnv({
      ALLOWED_ENDPOINT_HOSTS: 'evil.example.org',
      DEVELOPMENT_ENDPOINT_ALLOWLIST: 'postgres:5432,evil.example.org:5432',
    });
    expect(env as unknown as Record<string, unknown>).not.toHaveProperty(
      'ALLOWED_ENDPOINT_HOSTS',
    );
    expect(env as unknown as Record<string, unknown>).not.toHaveProperty(
      'DEVELOPMENT_ENDPOINT_ALLOWLIST',
    );
    expect(() =>
      assertAuditReadAccessPolicy({
        ...env,
        DATABASE_URL: 'postgresql://audit_app:p@evil.example.org:5433/audit_logs',
      }),
    ).toThrow(/loopback database host/);
  });

  it('accepts an explicit loopback JWKS URI', () => {
    expect(() =>
      assertAuditReadAccessPolicy(
        globalDevelopmentEnv({ KEYCLOAK_JWKS_URI: 'http://127.0.0.1:8180/jwks' }),
      ),
    ).not.toThrow();
  });

  it.each(['test', 'production'])('refuses global access with NODE_ENV=%s', (nodeEnv) => {
    const env = globalDevelopmentEnv();
    expect(() =>
      assertAuditReadAccessPolicy({ ...env, NODE_ENV: nodeEnv as AppEnv['NODE_ENV'] }),
    ).toThrow(/requires NODE_ENV=development/);
  });

  it('requires the synthetic-data attestation', () => {
    const env = globalDevelopmentEnv();
    expect(() =>
      assertAuditReadAccessPolicy({ ...env, AUDIT_SYNTHETIC_DATA_ONLY: false }),
    ).toThrow(/requires AUDIT_SYNTHETIC_DATA_ONLY=true/);
  });

  it.each([
    ['database', 'DATABASE_URL', 'postgresql://audit_app:p@db.example.org:5432/audit_logs'],
    ['issuer', 'KEYCLOAK_ISSUER_URL', 'https://sso.example.org/realms/audit-dev'],
    ['explicit JWKS', 'KEYCLOAK_JWKS_URI', 'https://sso.example.org/jwks'],
    ['broker', 'AMQP_CONSUMER_URL', 'amqp://audit-consumer-dev:p@broker.example.org:5672'],
  ])('requires a loopback %s host', (label, key, value) => {
    const env = globalDevelopmentEnv();
    expect(() => assertAuditReadAccessPolicy({ ...env, [key]: value })).toThrow(
      new RegExp(`loopback ${label} host`),
    );
  });

  it('fails closed for an unparsable infrastructure URL', () => {
    const env = globalDevelopmentEnv();
    expect(() => assertAuditReadAccessPolicy({ ...env, DATABASE_URL: 'not a url' })).toThrow(
      /loopback database host/,
    );
  });

  it('fails closed for an unparsable issuer URL', () => {
    const env = globalDevelopmentEnv();
    expect(() =>
      assertAuditReadAccessPolicy({ ...env, KEYCLOAK_ISSUER_URL: 'not a url' }),
    ).toThrow(/loopback issuer host/);
  });
});
