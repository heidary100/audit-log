import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthenticationError } from '../src/auth/errors.js';
import { OIDC_TOKEN_VERIFIER } from '../src/auth/tokens.js';
import { validateEnv } from '../src/config/env.validation.js';
import { createCanonicalExpressAdapter } from '../src/http/express-adapter.js';
import { HealthModule } from '../src/health/health.module.js';
import { HttpModule } from '../src/http/http.module.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { QueryModule } from '../src/query/query.module.js';
import { QUERY_DB } from '../src/query/query.tokens.js';
import { sqlParts, type QueryDatabase } from '../src/query/sql-database.js';

const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';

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

function row(): Record<string, unknown> {
  return {
    eventId: UUID,
    producerId: 'admin-console',
    receivedAt: '2026-12-05T09:41:00.000000Z',
    occurredAt: '2026-12-05T09:40:00.000000Z',
    redactedPaths: ['/change/after/apiKey'],
    event: { eventId: UUID, schemaVersion: '1.0' },
  };
}

function fakeDatabase(fail = false): QueryDatabase & { listCalls: number } {
  return {
    listCalls: 0,
    async query<Row>(query: Parameters<QueryDatabase['query']>[0]): Promise<Row[]> {
      if (fail) {
        throw { code: '08006' };
      }
      const { text } = sqlParts(query);
      if (text.includes('SELECT id::text')) {
        return [{ id: '42' }] as Row[];
      }
      if (text.includes('AS "observedCount"')) {
        return [
          {
            observedCount: 2,
            succeededCount: 2,
            failedCount: 0,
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
        return [row()] as Row[];
      }
      this.listCalls += 1;
      return [row()] as Row[];
    },
  };
}

interface TestApp {
  app: INestApplication;
  baseUrl: string;
  db: QueryDatabase & { listCalls: number };
  close(): Promise<void>;
}

async function createApp(fail = false): Promise<TestApp> {
  const db = fakeDatabase(fail);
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

describe('/v1/events real controllers and catch-all precedence', () => {
  let current: TestApp | undefined;

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  it('authenticates list requests and returns the real controller response', async () => {
    current = await createApp();
    expect((await fetch(`${current.baseUrl}/v1/events`)).status).toBe(401);

    const response = await fetch(`${current.baseUrl}/v1/events`, { headers: auth() });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [
        {
          receivedAt: '2026-12-05T09:41:00.000000Z',
          producerId: 'admin-console',
          redactionApplied: true,
          redactedPaths: ['/change/after/apiKey'],
          event: { eventId: UUID, schemaVersion: '1.0' },
        },
      ],
      nextCursor: null,
    });
    expect(current.db.listCalls).toBe(1);
  });

  it('accepts the list filters and rejects actorIdentifier before SQL', async () => {
    current = await createApp();
    const accepted = await fetch(
      `${current.baseUrl}/v1/events?order=occurredAt.desc&limit=10&category=ENTITY`,
      { headers: auth() },
    );
    expect(accepted.status).toBe(200);

    const rejected = await fetch(`${current.baseUrl}/v1/events?actorIdentifier=secret`, {
      headers: auth(),
    });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ status: 400 });
    expect(current.db.listCalls).toBe(1);
  });

  it('serves the detail controller before the catch-all and rejects malformed ids', async () => {
    current = await createApp();
    expect((await fetch(`${current.baseUrl}/v1/events/${UUID}`)).status).toBe(401);

    const found = await fetch(`${current.baseUrl}/v1/events/${UUID}`, { headers: auth() });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ producerId: 'admin-console' });

    const malformed = await fetch(`${current.baseUrl}/v1/events/NOT-A-UUID`, {
      headers: auth(),
    });
    expect(malformed.status).toBe(400);
  });

  it('returns 403 without the role before any query', async () => {
    current = await createApp();
    const response = await fetch(`${current.baseUrl}/v1/events`, {
      headers: auth('no-role-token'),
    });
    expect(response.status).toBe(403);
    expect(current.db.listCalls).toBe(0);
  });

  it('keeps the catch-all for unknown paths and unsupported methods', async () => {
    current = await createApp();
    const unknown = await fetch(`${current.baseUrl}/v1/unknown`, { headers: auth() });
    expect(unknown.status).toBe(404);

    const unsupported = await fetch(`${current.baseUrl}/v1/events`, {
      method: 'POST',
      headers: auth(),
    });
    expect(unsupported.status).toBe(405);
    expect(unsupported.headers.get('allow')).toBe('GET');
  });

  it('maps database unavailability to sanitized 503 for list, detail and batch', async () => {
    current = await createApp(true);
    for (const path of [
      '/v1/events',
      `/v1/events/${UUID}`,
      '/v1/producers/admin-console/batches/0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
    ]) {
      const response = await fetch(`${current.baseUrl}${path}`, { headers: auth() });
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toContain('application/problem+json');
      const body = await response.text();
      expect(body).toContain('The audit database is unavailable.');
      expect(body).not.toContain('08006');
    }
  });

  it('keeps operational ETag behavior unchanged after a /v1 request', async () => {
    current = await createApp();
    const expressApp = current.app.getHttpAdapter().getInstance() as {
      get(name: string): unknown;
    };
    const etagSetting = expressApp.get('etag');
    const before = await fetch(`${current.baseUrl}/health/live`);
    const beforeTag = before.headers.get('etag');
    const v1 = await fetch(`${current.baseUrl}/v1/events`, { headers: auth() });
    expect(v1.headers.get('etag')).toBeNull();
    const after = await fetch(`${current.baseUrl}/health/live`);
    const afterTag = after.headers.get('etag');

    // This Nest/Express test harness may not emit an ETag for the health body.
    // Never invent one; instead prove the app-wide ETag setting was restored
    // and compare the actual before/after behavior. When an ETag is present,
    // require it to remain present and equal.
    expect(etagSetting).not.toBe(false);
    expect(expressApp.get('etag')).not.toBe(false);
    if (beforeTag !== null) {
      expect(afterTag).toBe(beforeTag);
    } else {
      expect(afterTag).toBeNull();
    }
    expect(await after.json()).toEqual(await before.json());
  });

  it('serves the real batch controller before the catch-all', async () => {
    current = await createApp();
    expect(
      (
        await fetch(
          `${current.baseUrl}/v1/producers/admin-console/batches/0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a`,
        )
      ).status,
    ).toBe(401);

    const response = await fetch(
      `${current.baseUrl}/v1/producers/admin-console/batches/0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a`,
      { headers: auth() },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      producerId: 'admin-console',
      batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
      status: 'IN_PROGRESS',
      declaredTotal: 3,
      observedCount: 2,
      missingCount: 1,
    });
  });
});
