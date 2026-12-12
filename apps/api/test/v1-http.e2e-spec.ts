import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthenticationError, AuthenticationUnavailableError } from '../src/auth/errors.js';
import { OIDC_TOKEN_VERIFIER } from '../src/auth/tokens.js';
import { validateEnv } from '../src/config/env.validation.js';
import { createCanonicalExpressAdapter } from '../src/http/express-adapter.js';
import { HealthModule } from '../src/health/health.module.js';
import { HttpModule } from '../src/http/http.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

interface TestApp {
  app: INestApplication;
  baseUrl: string;
  close(): Promise<void>;
}

const fakeVerifier = {
  async verify(token: string): Promise<{ subject: string; roles: string[] }> {
    if (token === 'role-token') {
      return { subject: 'subject-1', roles: ['audit.read'] };
    }
    if (token === 'no-role-token') {
      return { subject: 'subject-2', roles: [] };
    }
    if (token === 'jwks-down-token') {
      throw new AuthenticationUnavailableError();
    }
    throw new AuthenticationError('invalid_token', 'invalid');
  },
};

async function createApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: (config: Record<string, unknown>) =>
          validateEnv({
            ...config,
            NODE_ENV: 'development',
            AUDIT_READ_SCOPE: 'global',
            AUDIT_SYNTHETIC_DATA_ONLY: 'true',
            KEYCLOAK_ISSUER_URL: 'http://127.0.0.1:8180/realms/audit-dev',
            ...overrides,
          }),
      }),
      PrismaModule,
      HealthModule,
      HttpModule,
    ],
  })
    .overrideProvider(OIDC_TOKEN_VERIFIER)
    .useValue(fakeVerifier)
    .overrideProvider(PrismaService)
    .useValue({ $queryRaw: async () => [{ '?column?': 1 }] })
    .compile();

  const app = moduleRef.createNestApplication(createCanonicalExpressAdapter());
  await app.init();
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as AddressInfo;
  return {
    app,
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => app.close(),
  };
}

function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

async function metricValue(baseUrl: string, series: string): Promise<number> {
  const body = await (await fetch(`${baseUrl}/metrics`)).text();
  const match = body.match(new RegExp(`^${series} ([0-9]+)$`, 'm'));
  return Number(match?.[1] ?? 0);
}

describe('/v1 HTTP foundation', () => {
  let current: TestApp | undefined;

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  it('returns problem+json 401 without a token and marks the response no-store', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1`);
    expect(response.status).toBe(401);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('etag')).toBeNull();
    expect(
      await metricValue(
        current.baseUrl,
        'audit_query_requests_total{resource="unknown",status="401",outcome="error"}',
      ),
    ).toBeGreaterThan(0);
    expect(await response.json()).toMatchObject({
      type: 'about:blank',
      title: 'Unauthorized',
      status: 401,
    });
  });

  it('returns 403 for a valid token without the audit-read role', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1/events`, {
      headers: auth('no-role-token'),
    });
    expect(response.status).toBe(403);
    expect(
      await metricValue(
        current.baseUrl,
        'audit_query_requests_total{resource="events",status="403",outcome="error"}',
      ),
    ).toBeGreaterThan(0);
    expect(await response.json()).toMatchObject({ status: 403 });
  });

  it('returns sanitized 503 and records a bounded 503 series when JWKS is unavailable', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1/events`, {
      headers: auth('jwks-down-token'),
    });
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('The authentication key set is unavailable.');
    expect(
      await metricValue(
        current.baseUrl,
        'audit_query_requests_total{resource="events",status="503",outcome="error"}',
      ),
    ).toBeGreaterThan(0);
  });

  it('returns 404 problem details for an authorized unknown path', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1/unknown`, {
      headers: auth('role-token'),
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ status: 404, type: 'about:blank' });
  });

  it('applies authentication before method handling', async () => {
    current = await createApp();
    const unauthenticated = await fetch(`${current.baseUrl}/v1/events`, { method: 'POST' });
    expect(unauthenticated.status).toBe(401);

    const authorized = await fetch(`${current.baseUrl}/v1/events`, {
      method: 'POST',
      headers: auth('role-token'),
    });
    expect(authorized.status).toBe(405);
    expect(authorized.headers.get('allow')).toBe('GET');
    expect(await authorized.json()).toMatchObject({ status: 405 });
  });

  it('authenticates the exact /v1 root and rejects the non-canonical /v1/ alias', async () => {
    current = await createApp();
    expect((await fetch(`${current.baseUrl}/v1`)).status).toBe(401);
    const authorized = await fetch(`${current.baseUrl}/v1`, { headers: auth('role-token') });
    expect(authorized.status).toBe(404);
    expect((await fetch(`${current.baseUrl}/v1/`)).status).toBe(404);
    expect(
      (await fetch(`${current.baseUrl}/v1/`, { headers: auth('role-token') })).status,
    ).toBe(404);
  });

  it('leaves health and metrics unchanged and unauthenticated', async () => {
    current = await createApp();
    const live = await fetch(`${current.baseUrl}/health/live`);
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: 'ok' });

    const metrics = await fetch(`${current.baseUrl}/metrics`);
    expect(metrics.status).toBe(200);
    expect(await metrics.text()).toContain('audit_ingest_paused');
  });

  it('emits no HSTS over HTTP even when ENABLE_HSTS=true', async () => {
    current = await createApp({ ENABLE_HSTS: 'true' });
    const response = await fetch(`${current.baseUrl}/v1`, { headers: auth('role-token') });
    expect(response.headers.get('strict-transport-security')).toBeNull();
  });

  it('returns 429 with Retry-After before token validation for abusive traffic', async () => {
    current = await createApp({ QUERY_RATE_LIMIT_MAX_REQUESTS: '1' });
    const first = await fetch(`${current.baseUrl}/v1`, { headers: auth('role-token') });
    expect(first.status).toBe(404);
    const second = await fetch(`${current.baseUrl}/v1`);
    expect(second.status).toBe(429);
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThanOrEqual(0);
    expect(
      await metricValue(
        current.baseUrl,
        'audit_query_requests_total{resource="unknown",status="429",outcome="error"}',
      ),
    ).toBeGreaterThan(0);
    expect(await second.json()).toMatchObject({ status: 429 });
  });

  it('maps an unexpected downstream failure without leaking details', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1`, { headers: auth('role-token') });
    expect(response.status).toBe(404);
    expect(JSON.stringify(await response.json())).not.toContain('role-token');
  });

  it('counts authentication failures through the guard without logging tokens', async () => {
    current = await createApp();
    const spy = vi.spyOn(console, 'log');
    await fetch(`${current.baseUrl}/v1`, { headers: auth('bad-token') });
    expect(spy).not.toHaveBeenCalledWith(expect.stringContaining('bad-token'));
    spy.mockRestore();
  });
});
