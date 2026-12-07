import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../config/env.validation.js';
import { OidcJwksClient } from './jwks-client.js';
import { OidcTokenVerifier } from './token-verifier.js';
import { buildJwksClient, buildTokenVerifier } from './auth.module.js';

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
});
