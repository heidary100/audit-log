import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppEnv } from '../config/env.validation.js';
import { loadAuditReadPolicy, type AuditReadPolicy } from './audit-read-policy.js';
import { OidcJwksClient, type JwksClientOptions } from './jwks-client.js';
import { OidcTokenVerifier, type TokenVerifierConfig } from './token-verifier.js';
import {
  AUDIT_READ_POLICY,
  OIDC_JWKS_CLIENT,
  OIDC_TOKEN_VERIFIER,
} from './tokens.js';

export interface InternalComposeJwksGates {
  readonly NODE_ENV: AppEnv['NODE_ENV'];
  readonly AUDIT_READ_SCOPE: AppEnv['AUDIT_READ_SCOPE'];
  readonly AUDIT_SYNTHETIC_DATA_ONLY: boolean;
}

/**
 * The internal Compose JWKS HTTP exception is enabled only by the same three
 * gates as the endpoint allowlist, and only when a JWKS URI is configured.
 */
export function shouldAllowInternalComposeJwks(
  gates: InternalComposeJwksGates,
  jwksUri: string | undefined,
): jwksUri is string {
  return (
    gates.NODE_ENV === 'development' &&
    gates.AUDIT_READ_SCOPE === 'global' &&
    gates.AUDIT_SYNTHETIC_DATA_ONLY === true &&
    jwksUri !== undefined
  );
}

/** Build the OIDC/JWKS client options (exported for focused unit tests). */
export function buildJwksClientOptions(
  config: ConfigService<AppEnv, true>,
): JwksClientOptions {
  const nodeEnv = config.get('NODE_ENV', { infer: true });
  const jwksUri = config.get('KEYCLOAK_JWKS_URI', { infer: true });
  const allowInternalComposeJwks = shouldAllowInternalComposeJwks(
    {
      NODE_ENV: nodeEnv,
      AUDIT_READ_SCOPE: config.get('AUDIT_READ_SCOPE', { infer: true }),
      AUDIT_SYNTHETIC_DATA_ONLY: config.get('AUDIT_SYNTHETIC_DATA_ONLY', { infer: true }),
    },
    jwksUri,
  );
  const internalComposeJwksUri = allowInternalComposeJwks ? jwksUri : undefined;

  return {
    issuer: config.get('KEYCLOAK_ISSUER_URL', { infer: true }),
    ...(jwksUri === undefined ? {} : { jwksUri }),
    timeoutMs: config.get('KEYCLOAK_HTTP_TIMEOUT_MS', { infer: true }),
    cacheMaxAgeSeconds: config.get('KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS', { infer: true }),
    allowInsecureHttp: nodeEnv === 'development' || nodeEnv === 'test',
    allowInternalComposeJwks,
    ...(internalComposeJwksUri === undefined ? {} : { internalComposeJwksUri }),
  };
}

/** Build the configured OIDC/JWKS client (exported for focused unit tests). */
export function buildJwksClient(config: ConfigService<AppEnv, true>): OidcJwksClient {
  return new OidcJwksClient(buildJwksClientOptions(config));
}

/** Build the configured token verifier over the JWKS interface. */
export function buildTokenVerifier(
  config: ConfigService<AppEnv, true>,
  keys: OidcJwksClient,
): OidcTokenVerifier {
  const tokenConfig: TokenVerifierConfig = {
    issuer: config.get('KEYCLOAK_ISSUER_URL', { infer: true }),
    audience: config.get('KEYCLOAK_AUDIENCE', { infer: true }),
    clientId: config.get('KEYCLOAK_CLIENT_ID', { infer: true }),
    roleSource: config.get('KEYCLOAK_ROLE_SOURCE', { infer: true }),
    roleName: config.get('KEYCLOAK_AUDIT_READ_ROLE', { infer: true }),
    tokenType: config.get('KEYCLOAK_TOKEN_TYPE', { infer: true }),
    clockToleranceSeconds: config.get('KEYCLOAK_CLOCK_TOLERANCE_SECONDS', { infer: true }),
    allowedAlgorithms: config.get('KEYCLOAK_ALLOWED_ALGORITHMS', { infer: true }),
  };
  return new OidcTokenVerifier(tokenConfig, keys);
}

/** Build the scoped audit-read policy when `AUDIT_READ_SCOPE=scoped`. */
export function buildAuditReadPolicy(
  config: ConfigService<AppEnv, true>,
): AuditReadPolicy | undefined {
  if (config.get('AUDIT_READ_SCOPE', { infer: true }) !== 'scoped') {
    return undefined;
  }
  const policyFile = config.get('AUDIT_READ_POLICY_FILE', { infer: true });
  if (policyFile === undefined || policyFile === '') {
    throw new Error('AUDIT_READ_POLICY_FILE is required when AUDIT_READ_SCOPE=scoped');
  }
  return loadAuditReadPolicy(policyFile);
}

/**
 * Keycloak OIDC verification provider. The verifier is exposed behind a
 * small interface so tests can inject a local JWKS fixture or a fake without
 * network I/O, while production uses the real discovery/JWKS client.
 */
@Module({
  providers: [
    {
      provide: OIDC_JWKS_CLIENT,
      inject: [ConfigService],
      useFactory: buildJwksClient,
    },
    {
      provide: OIDC_TOKEN_VERIFIER,
      inject: [ConfigService, OIDC_JWKS_CLIENT],
      useFactory: buildTokenVerifier,
    },
    {
      provide: AUDIT_READ_POLICY,
      inject: [ConfigService],
      useFactory: buildAuditReadPolicy,
    },
  ],
  exports: [OIDC_TOKEN_VERIFIER, AUDIT_READ_POLICY],
})
export class AuthModule {}
