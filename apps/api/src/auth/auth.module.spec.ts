import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { INTERNAL_COMPOSE_JWKS_URI } from '../config/development-endpoint-allowlist.js';
import { OidcJwksClient } from './jwks-client.js';
import { OidcTokenVerifier } from './token-verifier.js';
import {
  buildAuditReadPolicy,
  buildJwksClient,
  buildJwksClientOptions,
  buildTokenVerifier,
  shouldAllowInternalComposeJwks,
} from './auth.module.js';

function config(values: Partial<AppEnv>): ConfigService<AppEnv, true> {
  return {
    get: (key: keyof AppEnv) => values[key],
  } as unknown as ConfigService<AppEnv, true>;
}

const base: Partial<AppEnv> = {
  NODE_ENV: 'test',
  KEYCLOAK_ISSUER_URL: 'http://127.0.0.1:8180/realms/audit-dev',
  KEYCLOAK_JWKS_URI: undefined,
  KEYCLOAK_HTTP_TIMEOUT_MS: 5_000,
  KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS: 300,
  KEYCLOAK_AUDIENCE: 'audit-service',
  KEYCLOAK_CLIENT_ID: 'audit-service',
  KEYCLOAK_ROLE_SOURCE: 'realm',
  KEYCLOAK_AUDIT_READ_ROLE: 'audit.read',
  KEYCLOAK_TOKEN_TYPE: 'Bearer',
  KEYCLOAK_CLOCK_TOLERANCE_SECONDS: 10,
  KEYCLOAK_ALLOWED_ALGORITHMS: ['RS256'],
};

describe('auth module factories', () => {
  it('builds the JWKS client with or without an explicit URI in development/test', () => {
    expect(buildJwksClient(config(base))).toBeInstanceOf(OidcJwksClient);
    expect(
      buildJwksClient(config({ ...base, KEYCLOAK_JWKS_URI: 'http://127.0.0.1:8180/jwks' })),
    ).toBeInstanceOf(OidcJwksClient);
  });

  it('omits the internal Compose exception when the JWKS URI is absent', () => {
    const options = buildJwksClientOptions(config(base));
    expect(options.jwksUri).toBeUndefined();
    expect(options.allowInternalComposeJwks).toBe(false);
    expect('internalComposeJwksUri' in options).toBe(false);
  });

  it('enables the internal Compose exception only with all three gates and a URI', () => {
    const options = buildJwksClientOptions(
      config({
        ...base,
        NODE_ENV: 'development',
        AUDIT_READ_SCOPE: 'global',
        AUDIT_SYNTHETIC_DATA_ONLY: true,
        KEYCLOAK_JWKS_URI: INTERNAL_COMPOSE_JWKS_URI,
      }),
    );
    expect(options.allowInternalComposeJwks).toBe(true);
    expect(options.internalComposeJwksUri).toBe(INTERNAL_COMPOSE_JWKS_URI);
  });

  it.each([
    ['NODE_ENV=test', { NODE_ENV: 'test' as const }],
    ['NODE_ENV=production', { NODE_ENV: 'production' as const }],
    ['a missing global scope', { AUDIT_READ_SCOPE: undefined }],
    ['a missing synthetic-data attestation', { AUDIT_SYNTHETIC_DATA_ONLY: false }],
    ['a missing JWKS URI', { KEYCLOAK_JWKS_URI: undefined }],
  ])('keeps the internal Compose exception disabled with %s', (_label, override) => {
    const options = buildJwksClientOptions(
      config({
        ...base,
        NODE_ENV: 'development',
        AUDIT_READ_SCOPE: 'global',
        AUDIT_SYNTHETIC_DATA_ONLY: true,
        KEYCLOAK_JWKS_URI: INTERNAL_COMPOSE_JWKS_URI,
        ...override,
      }),
    );
    expect(options.allowInternalComposeJwks).toBe(false);
    expect('internalComposeJwksUri' in options).toBe(false);
  });

  it('uses the explicit NODE_ENV to decide whether HTTP is allowed', () => {
    expect(buildJwksClient(config({ ...base, NODE_ENV: 'development' }))).toBeInstanceOf(
      OidcJwksClient,
    );
    expect(buildJwksClient(config({ ...base, NODE_ENV: 'production' }))).toBeInstanceOf(
      OidcJwksClient,
    );
  });

  it('builds a token verifier over the key-set interface', () => {
    const keys = buildJwksClient(config(base));
    expect(buildTokenVerifier(config(base), keys)).toBeInstanceOf(OidcTokenVerifier);
  });

  it('loads the audit read policy only when AUDIT_READ_SCOPE is scoped', () => {
    expect(buildAuditReadPolicy(config({ ...base, AUDIT_READ_SCOPE: 'global' }))).toBeUndefined();
    expect(() =>
      buildAuditReadPolicy(
        config({ ...base, AUDIT_READ_SCOPE: 'scoped', AUDIT_READ_POLICY_FILE: undefined }),
      ),
    ).toThrow(/AUDIT_READ_POLICY_FILE is required/);
    const policy = buildAuditReadPolicy(
      config({
        ...base,
        AUDIT_READ_SCOPE: 'scoped',
        AUDIT_READ_POLICY_FILE: 'config/audit-read-policy.example.json',
      }),
    );
    expect(policy?.resolveAllowedProducers(['audit.pilot-product.read'])).toEqual([
      'pilot-product-staging',
    ]);
  });
});

describe('shouldAllowInternalComposeJwks', () => {
  const enabledGates = {
    NODE_ENV: 'development' as const,
    AUDIT_READ_SCOPE: 'global' as const,
    AUDIT_SYNTHETIC_DATA_ONLY: true,
  };

  it('is true only with all gates and a defined URI', () => {
    expect(shouldAllowInternalComposeJwks(enabledGates, INTERNAL_COMPOSE_JWKS_URI)).toBe(true);
  });

  it.each([
    ['NODE_ENV=test', { ...enabledGates, NODE_ENV: 'test' as const }],
    ['NODE_ENV=production', { ...enabledGates, NODE_ENV: 'production' as const }],
    ['no global scope', { ...enabledGates, AUDIT_READ_SCOPE: undefined }],
    ['no synthetic-data attestation', { ...enabledGates, AUDIT_SYNTHETIC_DATA_ONLY: false }],
  ])('is false with %s', (_label, gates) => {
    expect(shouldAllowInternalComposeJwks(gates, INTERNAL_COMPOSE_JWKS_URI)).toBe(false);
  });

  it('is false when the JWKS URI is absent', () => {
    expect(shouldAllowInternalComposeJwks(enabledGates, undefined)).toBe(false);
  });
});
