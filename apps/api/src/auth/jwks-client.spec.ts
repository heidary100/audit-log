import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, type JSONWebKeySet } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthenticationUnavailableError } from './errors.js';
import { JWKS_REFRESH_COOLDOWN_MS, OidcJwksClient } from './jwks-client.js';

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

interface TestServer {
  readonly url: string;
  readonly requests: string[];
  close(): Promise<void>;
}

async function startServer(handler: Handler): Promise<TestServer> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

class FakeClock {
  value = 0;

  now(): number {
    return this.value;
  }
}

let jwks: JSONWebKeySet;

beforeAll(async () => {
  const { publicKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = await exportJWK(publicKey);
  jwks = { keys: [{ ...jwk, kid: 'key-1', alg: 'RS256', use: 'sig' }] };
});

describe('OidcJwksClient', () => {
  const servers: TestServer[] = [];

  afterAll(async () => {
    await Promise.all(servers.map(async (server) => server.close()));
  });

  async function server(handler: Handler): Promise<TestServer> {
    const created = await startServer(handler);
    servers.push(created);
    return created;
  }

  it('loads an explicit JWKS and caches it', async () => {
    const test = await server((_request, response) => json(response, 200, jwks));
    const clock = new FakeClock();
    const client = new OidcJwksClient({
      issuer: test.url,
      jwksUri: `${test.url}/jwks`,
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
      clock,
    });

    const first = await client.getKeySet();
    expect(first.jwksUri).toBe(`${test.url}/jwks`);
    expect(typeof first.keySet).toBe('function');
    const second = await client.getKeySet();
    expect(second).toBe(first);
    expect(test.requests).toEqual(['/jwks']);
  });

  it('refreshes after the cache max age and honours the forced-refresh cooldown', async () => {
    const test = await server((_request, response) => json(response, 200, jwks));
    const clock = new FakeClock();
    const client = new OidcJwksClient({
      issuer: test.url,
      jwksUri: `${test.url}/jwks`,
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 10,
      allowInsecureHttp: true,
      clock,
    });

    const first = await client.getKeySet();
    clock.value = 1_000;
    expect(await client.getKeySet(true)).toBe(first);
    expect(test.requests).toHaveLength(1);

    clock.value = JWKS_REFRESH_COOLDOWN_MS + 1;
    const second = await client.getKeySet(true);
    expect(second).not.toBe(first);
    expect(test.requests).toHaveLength(2);

    clock.value = JWKS_REFRESH_COOLDOWN_MS + 1 + 10_000;
    await client.getKeySet();
    expect(test.requests).toHaveLength(3);
  });

  it('performs issuer discovery and accepts a trailing-slash issuer', async () => {
    let base = '';
    const test = await server((request, response) => {
      if (request.url === '/realms/test/.well-known/openid-configuration') {
        json(response, 200, { issuer: `${base}/realms/test`, jwks_uri: `${base}/jwks` });
        return;
      }
      if (request.url === '/jwks') {
        json(response, 200, jwks);
        return;
      }
      json(response, 404, {});
    });
    base = test.url;
    const client = new OidcJwksClient({
      issuer: `${test.url}/realms/test/`,
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(client.getKeySet()).resolves.toMatchObject({ jwksUri: `${test.url}/jwks` });
  });

  it.each([
    ['a non-object discovery document', 'text'],
    ['a missing discovery issuer', { jwks_uri: 'x' }],
    ['a mismatched discovery issuer', { issuer: 'https://other.invalid', jwks_uri: 'x' }],
    ['a missing jwks_uri', { issuer: 'placeholder' }],
  ])('fails closed for %s', async (_label, discovery) => {
    let base = '';
    const test = await server((_request, response) => {
      const document =
        typeof discovery === 'object' && discovery !== null && 'issuer' in discovery && discovery.issuer === 'placeholder'
          ? { issuer: `${base}/realms/test` }
          : discovery;
      json(response, 200, document);
    });
    base = test.url;
    const client = new OidcJwksClient({
      issuer: `${test.url}/realms/test`,
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(client.getKeySet()).rejects.toBeInstanceOf(AuthenticationUnavailableError);
  });

  it.each([
    ['a non-object JWKS', 'text'],
    ['a JWKS without keys', { noKeys: true }],
    ['a malformed key set', { keys: [null] }],
  ])('fails closed for %s', async (_label, document) => {
    const test = await server((_request, response) => json(response, 200, document));
    const client = new OidcJwksClient({
      issuer: test.url,
      jwksUri: `${test.url}/jwks`,
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(client.getKeySet()).rejects.toBeInstanceOf(AuthenticationUnavailableError);
  });

  it('refuses a redirect', async () => {
    const test = await server((_request, response) => {
      response.writeHead(302, { location: '/jwks-other' });
      response.end();
    });
    const client = new OidcJwksClient({
      issuer: test.url,
      jwksUri: `${test.url}/jwks`,
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(client.getKeySet()).rejects.toThrow(/redirect was refused/);
  });

  it('refuses a non-OK response and invalid JSON', async () => {
    const failing = await server((_request, response) => {
      response.writeHead(500);
      response.end('no');
    });
    const invalid = await server((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{');
    });
    for (const test of [failing, invalid]) {
      const client = new OidcJwksClient({
        issuer: test.url,
        jwksUri: `${test.url}/jwks`,
        timeoutMs: 1_000,
        cacheMaxAgeSeconds: 300,
        allowInsecureHttp: true,
      });
      await expect(client.getKeySet()).rejects.toBeInstanceOf(AuthenticationUnavailableError);
    }
  });

  it('bounds the request timeout', async () => {
    const test = await server((_request, response) => {
      setTimeout(() => json(response, 200, jwks), 500);
    });
    const client = new OidcJwksClient({
      issuer: test.url,
      jwksUri: `${test.url}/jwks`,
      timeoutMs: 20,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(client.getKeySet()).rejects.toThrow(/could not be retrieved/);
  });

  it('fails closed when the endpoint is unreachable', async () => {
    const test = await server((_request, response) => json(response, 200, jwks));
    const url = test.url;
    await test.close();
    servers.splice(servers.indexOf(test), 1);
    const client = new OidcJwksClient({
      issuer: url,
      jwksUri: `${url}/jwks`,
      timeoutMs: 100,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(client.getKeySet()).rejects.toThrow(/could not be retrieved/);
  });

  it('enforces HTTPS outside development for an explicit JWKS and the issuer', async () => {
    const insecureJwks = new OidcJwksClient({
      issuer: 'https://sso.ops.internal/realms/ops',
      jwksUri: 'http://sso.ops.internal/jwks',
      timeoutMs: 100,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: false,
    });
    await expect(insecureJwks.getKeySet()).rejects.toThrow(/explicit JWKS URL must use HTTPS/);

    const insecureIssuer = new OidcJwksClient({
      issuer: 'http://sso.ops.internal/realms/ops',
      timeoutMs: 100,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: false,
    });
    await expect(insecureIssuer.getKeySet()).rejects.toThrow(/issuer URL must use HTTPS/);
  });

  it('refuses a discovered non-HTTPS JWKS URI outside development', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            issuer: 'https://sso.ops.internal/realms/ops',
            jwks_uri: 'http://insecure.internal/jwks',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    ) as unknown as typeof fetch;
    const client = new OidcJwksClient({
      issuer: 'https://sso.ops.internal/realms/ops',
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: false,
      fetchFn,
    });
    await expect(client.getKeySet()).rejects.toThrow(/discovered JWKS URL must use HTTPS/);
  });

  it('requires loopback for insecure HTTP in development', async () => {
    const explicit = new OidcJwksClient({
      issuer: 'http://sso.dev.internal/realms/audit-dev',
      jwksUri: 'http://sso.dev.internal/jwks',
      timeoutMs: 100,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(explicit.getKeySet()).rejects.toThrow(/explicit JWKS URL must use HTTPS/);

    const issuer = new OidcJwksClient({
      issuer: 'http://sso.dev.internal/realms/audit-dev',
      timeoutMs: 100,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
    });
    await expect(issuer.getKeySet()).rejects.toThrow(/issuer URL must use HTTPS/);

    const fetchFn = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            issuer: 'http://127.0.0.1:8180/realms/audit-dev',
            jwks_uri: 'http://sso.dev.internal/jwks',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    ) as unknown as typeof fetch;
    const discovered = new OidcJwksClient({
      issuer: 'http://127.0.0.1:8180/realms/audit-dev',
      timeoutMs: 1_000,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: true,
      fetchFn,
    });
    await expect(discovered.getKeySet()).rejects.toThrow(/discovered JWKS URL must use HTTPS/);
  });

  it('rejects an invalid explicit JWKS URL', async () => {
    const client = new OidcJwksClient({
      issuer: 'https://sso.ops.internal/realms/ops',
      jwksUri: 'not a url',
      timeoutMs: 100,
      cacheMaxAgeSeconds: 300,
      allowInsecureHttp: false,
    });
    await expect(client.getKeySet()).rejects.toThrow(/explicit JWKS URL is invalid/);
  });
});
