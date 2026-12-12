import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthenticationError } from '../src/auth/errors.js';
import { OIDC_TOKEN_VERIFIER } from '../src/auth/tokens.js';
import { validateEnv } from '../src/config/env.validation.js';
import { HealthModule } from '../src/health/health.module.js';
import { createCanonicalExpressAdapter } from '../src/http/express-adapter.js';
import { HttpModule } from '../src/http/http.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { QueryModule } from '../src/query/query.module.js';
import { QUERY_DB } from '../src/query/query.tokens.js';
import { sqlParts, type QueryDatabase } from '../src/query/sql-database.js';

const EVENT_ID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';
const BATCH_ID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

const fakeVerifier = {
  async verify(token: string): Promise<{ subject: string; roles: string[] }> {
    if (token === 'role-token') {
      return { subject: 'subject-1', roles: ['audit.read'] };
    }
    if (token === 'no-role-token') {
      return { subject: 'subject-2', roles: [] };
    }
    throw new AuthenticationError('invalid_token', 'invalid');
  },
};

function storedRow(): Record<string, unknown> {
  return {
    eventId: EVENT_ID,
    producerId: 'admin-console',
    receivedAt: '2026-12-05T09:41:00.000000Z',
    occurredAt: '2026-12-05T09:40:00.000000Z',
    redactedPaths: [],
    event: { eventId: EVENT_ID, schemaVersion: '1.0' },
  };
}

type FakeDatabase = QueryDatabase & { readonly listCalls: number };

function fakeDatabase(): FakeDatabase {
  let listCalls = 0;
  return {
    get listCalls(): number {
      return listCalls;
    },
    async query<Row>(query: Parameters<QueryDatabase['query']>[0]): Promise<Row[]> {
      const { text } = sqlParts(query);
      if (text.includes('SELECT id::text')) {
        return [{ id: '42' }] as Row[];
      }
      if (text.includes('AS "observedCount"')) {
        return [
          {
            observedCount: 2,
            succeededCount: 2,
            failedCount: 1,
            distinctDeclaredTotals: 1,
            declaredTotal: 3,
            distinctSources: 1,
            storedDuplicateSequences: 0,
            storedOutOfRangeSequences: 0,
            withinStaleWindow: true,
            firstOccurredAt: '2026-12-05T09:50:00.000000Z',
            lastOccurredAt: '2026-12-05T09:50:01.000000Z',
            firstReceivedAt: '2026-12-05T09:50:00.100000Z',
            lastReceivedAt: '2026-12-05T09:50:01.100000Z',
          },
        ] as Row[];
      }
      if (text.includes('FROM ingestion_rejections')) {
        return [] as Row[];
      }
      if (text.includes('WHERE "eventId" = $1::uuid')) {
        return [storedRow()] as Row[];
      }
      listCalls += 1;
      return [storedRow()] as Row[];
    },
  };
}

interface TestApp {
  app: INestApplication;
  baseUrl: string;
  db: FakeDatabase;
  close(): Promise<void>;
}

async function createApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  const db = fakeDatabase();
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
      QueryModule,
      HttpModule,
    ],
  })
    .overrideProvider(OIDC_TOKEN_VERIFIER)
    .useValue(fakeVerifier)
    .overrideProvider(QUERY_DB)
    .useValue(db)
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
    db,
    close: () => app.close(),
  };
}

function auth(token = 'role-token'): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/**
 * Send the request target exactly as supplied. Using `fetch`/`URL` here would
 * normalize dot segments and fail to reproduce a raw HTTP client.
 */
function rawRequest(
  baseUrl: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<RawResponse> {
  const url = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path,
        method: 'GET',
        headers,
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body,
          });
        });
      },
    );
    request.on('error', reject);
    request.end();
  });
}

function expectFetchSecurityHeaders(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('etag')).toBeNull();
}

function expectRawSecurityHeaders(headers: http.IncomingHttpHeaders): void {
  expect(headers['cache-control']).toBe('no-store');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers.etag).toBeUndefined();
}

describe('canonical route security (C1)', () => {
  let current: TestApp | undefined;

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  it('rejects an unauthenticated canonical audit read without querying', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1/events`);
    expect(response.status).toBe(401);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expectFetchSecurityHeaders(response);
    expect(current.db.listCalls).toBe(0);
  });

  it.each([
    '/V1/events',
    '/V1/EVENTS',
    '/V1/Events',
    '/V1/events/',
    '/v1/events/',
  ])('does not route the non-canonical alias %s to an audit controller', async (path) => {
    current = await createApp();
    for (const headers of [{}, auth()]) {
      const response = await fetch(`${current.baseUrl}${path}`, { headers });
      expect(response.status).toBe(404);
      const body = await response.text();
      expect(body).not.toContain(EVENT_ID);
      expect(body).not.toContain('schemaVersion');
    }
    expect(current.db.listCalls).toBe(0);
  });

  it.each(['/%56%31/events', '/%76%31/events'])(
    'does not allow encoded alias %s to reach audit data',
    async (path) => {
      current = await createApp();
      for (const headers of [{}, auth()]) {
        const response = await fetch(`${current.baseUrl}${path}`, { headers });
        expect([401, 404]).toContain(response.status);
        const body = await response.text();
        expect(body).not.toContain(EVENT_ID);
        expect(body).not.toContain('schemaVersion');
      }
      expect(current.db.listCalls).toBe(0);
    },
  );

  it.each([
    '/v1/./events',
    '/v1/../v1/events',
    '/v1/%2e%2e/v1/events',
    '/v1//events',
    '//v1/events',
    '/v1\\events',
    '/v1/%2fevents',
    '/v1/%5cevents',
    '/v1/%252fevents',
  ])('rejects raw non-canonical path %s before the controller', async (path) => {
    current = await createApp();
    for (const headers of [{}, auth()]) {
      const response = await rawRequest(current.baseUrl, path, headers);
      expect(response.status).toBe(404);
      expect(response.body).not.toContain(EVENT_ID);
      expect(response.body).not.toContain('schemaVersion');
      expectRawSecurityHeaders(response.headers);
    }
    expect(current.db.listCalls).toBe(0);
  });

  it('fails malformed percent escapes safely at the HTTP parser or middleware', async () => {
    current = await createApp();
    for (const headers of [{}, auth()]) {
      const response = await rawRequest(current.baseUrl, '/v1/%ZZ/events', headers);
      expect([400, 404]).toContain(response.status);
      expect(response.body).not.toContain(EVENT_ID);
      expect(response.body).not.toContain('schemaVersion');
      expectRawSecurityHeaders(response.headers);
    }
    expect(current.db.listCalls).toBe(0);
  });

  it('still requires authentication when a client normalizes dot segments', async () => {
    current = await createApp();
    const unauthenticated = await fetch(`${current.baseUrl}/v1/./events`);
    expect(unauthenticated.status).toBe(401);
    const authorized = await fetch(`${current.baseUrl}/v1/./events`, { headers: auth() });
    expect(authorized.status).toBe(200);
    expect(current.db.listCalls).toBe(1);
  });

  it('does not treat query-string encoding as path encoding', async () => {
    current = await createApp();
    const response = await fetch(
      `${current.baseUrl}/v1/events?producerId=admin-console%2Ddev`,
      { headers: auth() },
    );
    expect(response.status).toBe(200);
    expect(current.db.listCalls).toBe(1);
  });

  it('protects batch routes against non-canonical aliases and missing auth', async () => {
    current = await createApp();
    const canonical = `/v1/producers/admin-console/batches/${BATCH_ID}`;
    expect((await fetch(`${current.baseUrl}/V1/producers/admin-console/batches/${BATCH_ID}`)).status).toBe(
      404,
    );
    expect((await fetch(`${current.baseUrl}${canonical}`)).status).toBe(401);
    expect(current.db.listCalls).toBe(0);
  });

  it('allows authenticated and authorized canonical list and batch requests', async () => {
    current = await createApp();
    const list = await fetch(`${current.baseUrl}/v1/events`, { headers: auth() });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      items: [{ event: { eventId: EVENT_ID, schemaVersion: '1.0' } }],
    });
    expect(current.db.listCalls).toBe(1);

    const batch = await fetch(
      `${current.baseUrl}/v1/producers/admin-console/batches/${BATCH_ID}`,
      { headers: auth() },
    );
    expect(batch.status).toBe(200);
    expect(await batch.json()).toMatchObject({
      producerId: 'admin-console',
      batchId: BATCH_ID,
    });
  });

  it('forbids an authenticated user without audit.read before any query', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1/events`, {
      headers: auth('no-role-token'),
    });
    expect(response.status).toBe(403);
    expectFetchSecurityHeaders(response);
    expect(current.db.listCalls).toBe(0);
  });

  it('keeps public liveness, readiness and metrics reachable without auth', async () => {
    current = await createApp();
    const live = await fetch(`${current.baseUrl}/health/live`);
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: 'ok' });

    const ready = await fetch(`${current.baseUrl}/health/ready`);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ status: 'ok' });

    const metrics = await fetch(`${current.baseUrl}/metrics`);
    expect(metrics.status).toBe(200);
    expect(await metrics.text()).toContain('audit_ingest_paused');
  });

  it('does not make unknown unversioned or /v1 paths public', async () => {
    current = await createApp();
    expect((await fetch(`${current.baseUrl}/not-a-route`)).status).toBe(404);
    expect((await fetch(`${current.baseUrl}/v1/unknown`)).status).toBe(401);
    const authorized = await fetch(`${current.baseUrl}/v1/unknown`, { headers: auth() });
    expect(authorized.status).toBe(404);
    expect(current.db.listCalls).toBe(0);
  });

  it.each([
    '/V1/events',
    '/v1/events/',
    '/%56%31/events',
    '/not-a-route',
  ])('sets consistent security headers on rejected path %s', async (path) => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}${path}`);
    expect(response.status).toBe(404);
    expectFetchSecurityHeaders(response);
  });

  it('preserves the response security headers on canonical private endpoints', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1/events`);
    expect(response.status).toBe(401);
    expectFetchSecurityHeaders(response);
  });

  it('still throttles canonical audit-query requests', async () => {
    current = await createApp({ QUERY_RATE_LIMIT_MAX_REQUESTS: '1' });
    const first = await fetch(`${current.baseUrl}/v1/events`, { headers: auth() });
    expect(first.status).toBe(200);
    const second = await fetch(`${current.baseUrl}/v1/events`, { headers: auth() });
    expect(second.status).toBe(429);
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThanOrEqual(0);
    expectFetchSecurityHeaders(second);
  });
});
