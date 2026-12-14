import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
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

const EVENT_A1 = '11111111-1111-4111-8111-111111111111';
const EVENT_A2 = '22222222-2222-4222-8222-222222222222';
const EVENT_B1 = '33333333-3333-4333-8333-333333333333';
const BATCH_UUID = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';

const tempDir = mkdtempSync(join(tmpdir(), 'audit-scoped-e2e-'));
const policyFile = join(tempDir, 'read-policy.json');
writeFileSync(
  policyFile,
  JSON.stringify({
    version: 1,
    roleMappings: [
      { role: 'audit.pilot-a.read', allowedProducerIds: ['pilot-a'] },
      { role: 'audit.pilot-b.read', allowedProducerIds: ['pilot-b'] },
    ],
  }),
  'utf8',
);

const registryFile = join(tempDir, 'producer-registry.json');
writeFileSync(
  registryFile,
  JSON.stringify({
    developmentOnly: false,
    producers: [
      {
        brokerUserId: 'pilot-a-broker',
        producerId: 'pilot-a',
        allowedSources: [{ product: 'pilot-product', environment: 'staging' }],
      },
    ],
  }),
  'utf8',
);

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

const fakeVerifier = {
  async verify(token: string): Promise<{ subject: string; roles: string[] }> {
    if (token === 'pilot-a-token') {
      return { subject: 'reader-a', roles: ['audit.pilot-a.read'] };
    }
    if (token === 'pilot-b-token') {
      return { subject: 'reader-b', roles: ['audit.pilot-b.read'] };
    }
    if (token === 'unmapped-token') {
      return { subject: 'reader-none', roles: ['audit.read'] };
    }
    throw new AuthenticationError('invalid_token', 'invalid');
  },
};

function makeRow(eventId: string, producerId: string, occurredAt: string) {
  return {
    eventId,
    producerId,
    receivedAt: occurredAt,
    occurredAt,
    redactedPaths: [],
    event: { eventId, schemaVersion: '1.0' },
  };
}

const storedRows = [
  makeRow(EVENT_A1, 'pilot-a', '2026-12-14T10:00:02.000000Z'),
  makeRow(EVENT_A2, 'pilot-a', '2026-12-14T10:00:01.000000Z'),
  makeRow(EVENT_B1, 'pilot-b', '2026-12-14T10:00:00.000000Z'),
];

function fakeDatabase(): QueryDatabase {
  return {
    async query<Row>(query: Parameters<QueryDatabase['query']>[0]): Promise<Row[]> {
      const { text, values } = sqlParts(query);
      if (text.includes('SELECT id::text')) {
        const eventId = values[0];
        const allowed = values.slice(1);
        const found = storedRows.find(
          (row) => row.eventId === eventId && allowed.includes(row.producerId),
        );
        return (found === undefined ? [] : [{ id: '42' }]) as Row[];
      }
      if (text.includes('AS "observedCount"')) {
        return [
          {
            observedCount: 2,
            succeededCount: 2,
            failedCount: 0,
            distinctDeclaredTotals: 1,
            declaredTotal: 2,
            distinctSources: 1,
            storedDuplicateSequences: 0,
            storedOutOfRangeSequences: 0,
            withinStaleWindow: true,
            firstOccurredAt: '2026-12-14T10:00:01.000000Z',
            lastOccurredAt: '2026-12-14T10:00:02.000000Z',
            firstReceivedAt: '2026-12-14T10:00:01.000000Z',
            lastReceivedAt: '2026-12-14T10:00:02.000000Z',
          },
        ] as Row[];
      }
      if (text.includes('FROM ingestion_rejections')) {
        return [] as Row[];
      }
      if (text.includes('WHERE "eventId" = $1::uuid')) {
        const eventId = values[0];
        const allowed = values.slice(1);
        const found = storedRows.find(
          (row) => row.eventId === eventId && allowed.includes(row.producerId),
        );
        return (found === undefined ? [] : [found]) as Row[];
      }
      const allowed = values.filter((v): v is string => v === 'pilot-a' || v === 'pilot-b');
      return storedRows.filter((row) => allowed.includes(row.producerId)) as Row[];
    },
  };
}

interface TestApp {
  app: INestApplication;
  baseUrl: string;
  close(): Promise<void>;
}

async function createStagingScopedApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: (config: Record<string, unknown>) =>
          validateEnv({
            ...config,
            NODE_ENV: 'production',
            DEPLOYMENT_ENVIRONMENT: 'staging',
            DATABASE_URL: 'postgresql://audit_app:secret@db.staging.internal:5432/audit_logs',
            AMQP_CONSUMER_USER: 'audit-consumer-staging',
            AMQP_CONSUMER_URL: 'amqps://audit-consumer-staging:secret@broker.staging.internal:5671',
            RABBITMQ_QUORUM_GROUP_SIZE: '1',
            RABBITMQ_MAX_LENGTH: '100000',
            RABBITMQ_MAX_LENGTH_BYTES: '104857600',
            RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
            PRODUCER_REGISTRY_FILE: registryFile,
            REJECTION_STORE_MAX_ROWS: '1000',
            REJECTION_STORE_MAX_BYTES: '67108864',
            REJECTION_STORE_WRITE_RATE_PER_SECOND: '20',
            KEYCLOAK_ISSUER_URL: 'https://auth.example.com/realms/audit-staging',
            KEYCLOAK_CLIENT_ID: 'audit-api-staging',
            KEYCLOAK_AUDIENCE: 'audit-api-staging',
            KEYCLOAK_ROLE_SOURCE: 'realm',
            KEYCLOAK_AUDIT_READ_ROLE: 'audit.pilot-a.read',
            KEYCLOAK_TOKEN_TYPE: 'Bearer',
            KEYCLOAK_HTTP_TIMEOUT_MS: '5000',
            KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS: '300',
            KEYCLOAK_CLOCK_TOLERANCE_SECONDS: '10',
            KEYCLOAK_ALLOWED_ALGORITHMS: 'RS256',
            AUDIT_READ_SCOPE: 'scoped',
            AUDIT_READ_POLICY_FILE: policyFile,
            AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
            AUDIT_CURSOR_ACTIVE_KEY_ID: 'staging-1',
            AUDIT_CURSOR_TTL_SECONDS: '900',
            QUERY_RATE_LIMIT_WINDOW_SECONDS: '60',
            QUERY_RATE_LIMIT_MAX_REQUESTS: '120',
            QUERY_RATE_LIMIT_MAX_KEYS: '10000',
            BATCH_STALE_AFTER_SECONDS: '3600',
            INGEST_VISIBILITY_LAG_SECONDS: '30',
            INGEST_TRANSACTION_TIMEOUT_MS: '25000',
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
    .useValue(fakeDatabase())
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

describe('O1 scoped read authorization (staging production-mode)', () => {
  let current: TestApp | undefined;

  afterEach(async () => {
    await current?.close();
    current = undefined;
  });

  it('isolates event list, detail, batch lookup, and cursors by producer scope', async () => {
    current = await createStagingScopedApp();

    // Unmapped role -> 403
    const denied = await fetch(`${current.baseUrl}/v1/events`, {
      headers: auth('unmapped-token'),
    });
    expect(denied.status).toBe(403);

    // Scoped list returns only pilot-a events and issues a cursor
    const page1 = await fetch(`${current.baseUrl}/v1/events?limit=1`, {
      headers: auth('pilot-a-token'),
    });
    expect(page1.status).toBe(200);
    const page1Json = (await page1.json()) as {
      items: Array<{ producerId: string }>;
      nextCursor: string | null;
    };
    expect(page1Json.items).toHaveLength(1);
    expect(page1Json.items[0]?.producerId).toBe('pilot-a');
    expect(page1Json.nextCursor).not.toBeNull();

    // Replaying pilot-a cursor under pilot-b scope -> 400
    const replay = await fetch(
      `${current.baseUrl}/v1/events?limit=1&cursor=${encodeURIComponent(page1Json.nextCursor as string)}`,
      { headers: auth('pilot-b-token') },
    );
    expect(replay.status).toBe(400);

    // Explicit cross-product producerId filter -> 403
    const crossFilter = await fetch(`${current.baseUrl}/v1/events?producerId=pilot-b`, {
      headers: auth('pilot-a-token'),
    });
    expect(crossFilter.status).toBe(403);

    // Own-product detail -> 200; cross-product detail -> 404 (no existence oracle)
    expect(
      (await fetch(`${current.baseUrl}/v1/events/${EVENT_A1}`, { headers: auth('pilot-a-token') }))
        .status,
    ).toBe(200);
    expect(
      (await fetch(`${current.baseUrl}/v1/events/${EVENT_B1}`, { headers: auth('pilot-a-token') }))
        .status,
    ).toBe(404);

    // Own-product batch -> 200; cross-product batch -> 403
    expect(
      (
        await fetch(`${current.baseUrl}/v1/producers/pilot-a/batches/${BATCH_UUID}`, {
          headers: auth('pilot-a-token'),
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${current.baseUrl}/v1/producers/pilot-b/batches/${BATCH_UUID}`, {
          headers: auth('pilot-a-token'),
        })
      ).status,
    ).toBe(403);
  });
});
