import { beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { OidcJwksClient } from '../../src/auth/jwks-client.js';
import { OidcTokenVerifier } from '../../src/auth/token-verifier.js';
import { AuthenticationError } from '../../src/auth/errors.js';
import {
  KEYCLOAK_CLIENT_ID,
  KEYCLOAK_ISSUER,
  KEYCLOAK_NO_ROLE,
  KEYCLOAK_READER,
  keycloakAvailable,
  passwordGrant,
} from './keycloak-helpers.js';

describe('Keycloak OIDC/JWKS integration', () => {
  let available = false;

  beforeAll(async () => {
    available = await keycloakAvailable();
  });

  function skipIfMissing(context: TestContext): boolean {
    if (!available) {
      context.skip('development Keycloak is not reachable at the configured issuer');
      return true;
    }
    return false;
  }

  function verifier(): OidcTokenVerifier {
    return new OidcTokenVerifier(
      {
        issuer: KEYCLOAK_ISSUER,
        audience: KEYCLOAK_CLIENT_ID,
        clientId: KEYCLOAK_CLIENT_ID,
        roleSource: 'realm',
        roleName: 'audit.read',
        tokenType: 'Bearer',
        clockToleranceSeconds: 10,
        allowedAlgorithms: ['RS256'],
      },
      new OidcJwksClient({
        issuer: KEYCLOAK_ISSUER,
        timeoutMs: 5_000,
        cacheMaxAgeSeconds: 300,
        allowInsecureHttp: true,
      }),
    );
  }

  it('discovers the issuer and verifies a real synthetic access token', async (context) => {
    if (skipIfMissing(context)) {
      return;
    }
    const token = await passwordGrant(KEYCLOAK_READER.username, KEYCLOAK_READER.password);
    expect(token).toBeDefined();

    const principal = await verifier().verify(token as string);
    expect(principal.subject).not.toBe('');
    expect(principal.roles).toContain('audit.read');
  });

  it('verifies a token without the role (authorization decides 403)', async (context) => {
    if (skipIfMissing(context)) {
      return;
    }
    const token = await passwordGrant(KEYCLOAK_NO_ROLE.username, KEYCLOAK_NO_ROLE.password);
    expect(token).toBeDefined();

    const principal = await verifier().verify(token as string);
    expect(principal.roles).not.toContain('audit.read');
  });

  it('rejects a tampered real token', async (context) => {
    if (skipIfMissing(context)) {
      return;
    }
    const token = await passwordGrant(KEYCLOAK_READER.username, KEYCLOAK_READER.password);
    expect(token).toBeDefined();
    const tampered = `${(token as string).slice(0, -2)}xx`;
    await expect(verifier().verify(tampered)).rejects.toBeInstanceOf(AuthenticationError);
  });
});
