import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type CryptoKey,
  type JSONWebKeySet,
} from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { AuthenticationError, AuthenticationUnavailableError } from './errors.js';
import { OidcTokenVerifier, type TokenVerifierConfig } from './token-verifier.js';

const ISSUER = 'https://sso.test.invalid/realms/audit-dev';
const AUDIENCE = 'audit-service';
const CLIENT_ID = 'audit-service';

let privateKey: CryptoKey;
let otherPrivateKey: CryptoKey;
let jwks: JSONWebKeySet;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256', { extractable: true });
  privateKey = pair.privateKey;
  const other = await generateKeyPair('RS256', { extractable: true });
  otherPrivateKey = other.privateKey;
  jwks = {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'key-1', alg: 'RS256', use: 'sig' }],
  };
});

function config(overrides: Partial<TokenVerifierConfig> = {}): TokenVerifierConfig {
  return {
    issuer: ISSUER,
    audience: AUDIENCE,
    clientId: CLIENT_ID,
    roleSource: 'realm',
    roleName: 'audit.read',
    tokenType: 'Bearer',
    clockToleranceSeconds: 10,
    allowedAlgorithms: ['RS256'],
    ...overrides,
  };
}

function provider(times: { count: number } = { count: 0 }): {
  getKeySet(force?: boolean): Promise<{ keySet: ReturnType<typeof createLocalJWKSet> }>;
} {
  const keySet = createLocalJWKSet(jwks);
  return {
    async getKeySet() {
      times.count += 1;
      return { keySet };
    },
  };
}

async function token(
  claims: Record<string, unknown> = {},
  options: { key?: CryptoKey; kid?: string; alg?: string } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    typ: 'Bearer',
    sub: 'user-1',
    realm_access: { roles: ['audit.read'] },
    ...claims,
  })
    .setProtectedHeader({ alg: options.alg ?? 'RS256', kid: options.kid ?? 'key-1' })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + 60)
    .sign(options.key ?? privateKey);
}

describe('OidcTokenVerifier', () => {
  it('verifies a token and returns only subject and roles', async () => {
    const verifier = new OidcTokenVerifier(config(), provider());
    await expect(verifier.verify(await token())).resolves.toEqual({
      subject: 'user-1',
      roles: ['audit.read'],
    });
  });

  it('reads client roles when configured', async () => {
    const verifier = new OidcTokenVerifier(
      config({ roleSource: 'client' }),
      provider(),
    );
    const signed = await token({
      realm_access: { roles: [] },
      resource_access: { [CLIENT_ID]: { roles: ['audit.read', 'extra'] } },
    });
    await expect(verifier.verify(signed)).resolves.toEqual({
      subject: 'user-1',
      roles: ['audit.read', 'extra'],
    });
  });

  it.each([
    ['a missing typ marker', { typ: undefined }],
    ['an ID-token typ marker', { typ: 'ID' }],
    ['an unknown typ marker', { typ: 'Other' }],
    ['a missing subject', { sub: undefined }],
    ['an empty subject', { sub: '' }],
    ['a non-string subject', { sub: 42 }],
  ])('rejects %s', async (_label, claims) => {
    const verifier = new OidcTokenVerifier(config(), provider());
    await expect(verifier.verify(await token(claims))).rejects.toBeInstanceOf(AuthenticationError);
  });

  it('rejects a validly signed token without exp', async () => {
    const now = Math.floor(Date.now() / 1000);
    const signed = await new SignJWT({ typ: 'Bearer', sub: 'u' })
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .sign(privateKey);
    const verifier = new OidcTokenVerifier(config(), provider());
    await expect(verifier.verify(signed)).rejects.toBeInstanceOf(AuthenticationError);
  });

  it('rejects an expired token beyond the clock tolerance', async () => {
    const now = Math.floor(Date.now() / 1000);
    const signed = await new SignJWT({ typ: 'Bearer', sub: 'u' })
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now - 60)
      .setExpirationTime(now - 30)
      .sign(privateKey);
    const verifier = new OidcTokenVerifier(config(), provider());
    await expect(verifier.verify(signed)).rejects.toBeInstanceOf(AuthenticationError);
  });

  it('accepts an expired token inside the configured clock tolerance', async () => {
    const now = Math.floor(Date.now() / 1000);
    const signed = await new SignJWT({ typ: 'Bearer', sub: 'u' })
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now - 60)
      .setExpirationTime(now - 5)
      .sign(privateKey);
    const verifier = new OidcTokenVerifier(config(), provider());
    await expect(verifier.verify(signed)).resolves.toMatchObject({ subject: 'u' });
  });

  it('rejects a not-yet-valid token', async () => {
    const now = Math.floor(Date.now() / 1000);
    const signed = await new SignJWT({ typ: 'Bearer', sub: 'u' })
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setNotBefore(now + 60)
      .setExpirationTime(now + 120)
      .sign(privateKey);
    const verifier = new OidcTokenVerifier(config(), provider());
    await expect(verifier.verify(signed)).rejects.toBeInstanceOf(AuthenticationError);
  });

  it('rejects a wrong issuer, wrong audience and a disallowed algorithm', async () => {
    const verifier = new OidcTokenVerifier(config(), provider());
    const now = Math.floor(Date.now() / 1000);
    const wrongIssuer = await new SignJWT({ typ: 'Bearer', sub: 'u' })
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer('https://other.invalid')
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(privateKey);
    await expect(verifier.verify(wrongIssuer)).rejects.toBeInstanceOf(AuthenticationError);

    const wrongAudience = await new SignJWT({ typ: 'Bearer', sub: 'u' })
      .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
      .setIssuer(ISSUER)
      .setAudience('other')
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(privateKey);
    await expect(verifier.verify(wrongAudience)).rejects.toBeInstanceOf(AuthenticationError);

    const hmaced = await new SignJWT({ typ: 'Bearer', sub: 'u' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(now)
      .setExpirationTime(now + 60)
      .sign(new TextEncoder().encode('secret-secret-secret-secret-secret'));
    await expect(verifier.verify(hmaced)).rejects.toBeInstanceOf(AuthenticationError);
  });

  it('rejects a token signed by the wrong key', async () => {
    const verifier = new OidcTokenVerifier(config(), provider());
    await expect(verifier.verify(await token({}, { key: otherPrivateKey }))).rejects.toBeInstanceOf(
      AuthenticationError,
    );
  });

  it('refreshes once on an unknown key id and then fails closed', async () => {
    const times = { count: 0 };
    const verifier = new OidcTokenVerifier(config(), provider(times));
    await expect(verifier.verify(await token({}, { kid: 'unknown' }))).rejects.toBeInstanceOf(
      AuthenticationError,
    );
    expect(times.count).toBe(2);
  });

  it('maps a key-set failure to an unavailable dependency', async () => {
    const verifier = new OidcTokenVerifier(config(), {
      async getKeySet() {
        throw new Error('boom');
      },
    });
    await expect(verifier.verify(await token())).rejects.toBeInstanceOf(
      AuthenticationUnavailableError,
    );
  });

  it('propagates an explicit unavailable-dependency error', async () => {
    const verifier = new OidcTokenVerifier(config(), {
      async getKeySet() {
        throw new AuthenticationUnavailableError();
      },
    });
    await expect(verifier.verify(await token())).rejects.toBeInstanceOf(
      AuthenticationUnavailableError,
    );
  });

  it('propagates a refresh failure after an unknown key id', async () => {
    const keySet = createLocalJWKSet(jwks);
    let calls = 0;
    const verifier = new OidcTokenVerifier(config(), {
      async getKeySet(force = false) {
        calls += 1;
        if (force) {
          throw new Error('refresh failed');
        }
        return { keySet };
      },
    });
    await expect(verifier.verify(await token({}, { kid: 'unknown' }))).rejects.toBeInstanceOf(
      AuthenticationUnavailableError,
    );
    expect(calls).toBe(2);
  });
});
