import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { validateEnv, type AppEnv } from '../../src/config/env.validation.js';
import { createCanonicalExpressAdapter } from '../../src/http/express-adapter.js';
import { HttpModule } from '../../src/http/http.module.js';
import { insertAcceptedEvent } from '../../src/persistence/event-repository.js';
import { PrismaModule } from '../../src/prisma/prisma.module.js';
import { QueryModule } from '../../src/query/query.module.js';
import {
  appPool,
  appUrl as databaseUrl,
  integrationEnabled,
  makeEventRecord,
  queryable,
  uuid,
} from './helpers.js';
import {
  KEYCLOAK_CLIENT_ID,
  KEYCLOAK_ISSUER,
  KEYCLOAK_NO_ROLE,
  KEYCLOAK_READER,
  keycloakAvailable,
  passwordGrant,
} from './keycloak-helpers.js';

const UUID = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';

function runtimeEnv(): AppEnv {
  return validateEnv({
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_URL: databaseUrl as string,
    AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:p@127.0.0.1:5672',
    RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
    KEYCLOAK_ISSUER_URL: KEYCLOAK_ISSUER,
    KEYCLOAK_CLIENT_ID: KEYCLOAK_CLIENT_ID,
    KEYCLOAK_AUDIENCE: KEYCLOAK_CLIENT_ID,
    KEYCLOAK_ROLE_SOURCE: 'realm',
    KEYCLOAK_AUDIT_READ_ROLE: 'audit.read',
    KEYCLOAK_TOKEN_TYPE: 'Bearer',
    KEYCLOAK_JWKS_URI: '',
    AUDIT_READ_SCOPE: 'global',
    AUDIT_SYNTHETIC_DATA_ONLY: 'true',
    AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
  });
}

describe.skipIf(!integrationEnabled)('real event controller AC-11 (Keycloak)', () => {
  let app: INestApplication;
  let pool: Pool;
  let baseUrl = '';
  let available = false;
  let producerId = '';
  let batchId = '';
  let failedLoginId = '';

  beforeAll(async () => {
    available = await keycloakAvailable();
    producerId = `producer-${uuid()}`;
    batchId = uuid();
    pool = appPool();
    expect(
      (await insertAcceptedEvent(queryable(pool), makeEventRecord({ producerId }))).class,
    ).toBe('accepted');
    expect(
      (
        await insertAcceptedEvent(
          queryable(pool),
          makeEventRecord({
            producerId,
            batchId,
            batchSequence: 0,
            batchTotal: 2,
          }),
        )
      ).class,
    ).toBe('accepted');

    failedLoginId = uuid();
    expect(
      (
        await insertAcceptedEvent(
          queryable(pool),
          makeEventRecord({
            eventId: failedLoginId,
            producerId,
            occurredAt: '2026-12-05T09:41:00.000003Z',
            category: 'AUTHENTICATION',
            action: 'LOGIN',
            outcome: 'FAILURE',
            actorType: 'UNRESOLVED',
            actorId: null,
            actorIdentifier: null,
            entityType: null,
            entityId: null,
            redactedPaths: ['/actor/identifier'],
            event: {
              schemaVersion: '1.0',
              eventId: failedLoginId,
              occurredAt: '2026-12-05T09:41:00.000Z',
              source: { product: 'admin-console', environment: 'production' },
              category: 'AUTHENTICATION',
              action: 'LOGIN',
              outcome: 'FAILURE',
              actor: { type: 'UNRESOLVED' },
              error: { code: 'AUTH_FAILED', message: 'Invalid credentials.' },
            },
          }),
        )
      ).class,
    ).toBe('accepted');

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: runtimeEnv,
        }),
        PrismaModule,
        QueryModule,
        HttpModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication(createCanonicalExpressAdapter());
    await app.init();
    const expressApp = app.getHttpAdapter().getInstance() as {
      get(name: string): unknown;
    };
    expect(expressApp.get('case sensitive routing')).toBe(true);
    expect(expressApp.get('strict routing')).toBe(true);
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  function skipIfMissing(context: TestContext): boolean {
    if (!available) {
      context.skip('development Keycloak is not reachable; M3 acceptance requires it');
      return true;
    }
    return false;
  }

  async function readerToken(): Promise<string> {
    const token = await passwordGrant(KEYCLOAK_READER.username, KEYCLOAK_READER.password);
    expect(token).toBeDefined();
    return token as string;
  }

  it('returns 401 with WWW-Authenticate without a token', async (context) => {
    if (skipIfMissing(context)) {
      return;
    }
    const response = await fetch(`${baseUrl}/v1/events`);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');

    const batch = await fetch(
      `${baseUrl}/v1/producers/${producerId}/batches/${batchId}`,
    );
    expect(batch.status).toBe(401);
  });

  it('returns 403 without the audit-read role and reveals no resource details', async (context) => {
    if (skipIfMissing(context)) {
      return;
    }
    const token = await passwordGrant(KEYCLOAK_NO_ROLE.username, KEYCLOAK_NO_ROLE.password);
    expect(token).toBeDefined();
    const response = await fetch(
      `${baseUrl}/v1/events?producerId=${producerId}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    expect(response.status).toBe(403);
    const body = await response.text();
    expect(body).not.toContain(producerId);
    expect(body).not.toContain(token);

    const batch = await fetch(
      `${baseUrl}/v1/producers/${producerId}/batches/${batchId}`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    expect(batch.status).toBe(403);
    expect(await batch.text()).not.toContain(batchId);
  });

  it('returns 200 for the real list and detail controllers with a role token', async (context) => {
    if (skipIfMissing(context)) {
      return;
    }
    const token = await readerToken();
    const headers = { authorization: `Bearer ${token}` };

    const list = await fetch(`${baseUrl}/v1/events?producerId=${producerId}`, { headers });
    expect(list.status).toBe(200);
    const page = (await list.json()) as { items: Array<{ event: { eventId: string } }>; nextCursor: unknown };
    expect(page.items).toHaveLength(3);
    const eventId = page.items[0]?.event.eventId as string;
    expect(eventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(page.nextCursor).toBeNull();

    const detail = await fetch(`${baseUrl}/v1/events/${eventId}`, { headers });
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ producerId });

    const missing = await fetch(`${baseUrl}/v1/events/${UUID}`, { headers });
    expect(missing.status).toBe(404);

    const failedLogin = await fetch(`${baseUrl}/v1/events/${failedLoginId}`, { headers });
    expect(failedLogin.status).toBe(200);
    const loginBody = await failedLogin.text();
    expect(loginBody).not.toContain('typed-password');
    expect(JSON.parse(loginBody)).toMatchObject({
      redactionApplied: true,
      redactedPaths: expect.arrayContaining(['/actor/identifier']),
      event: { action: 'LOGIN', outcome: 'FAILURE' },
    });
    expect(JSON.parse(loginBody).event.actor.identifier).toBeUndefined();
  });

  it('returns 200 for the real batch controller and rejects actorIdentifier', async (context) => {
    if (skipIfMissing(context)) {
      return;
    }
    const token = await readerToken();
    const headers = { authorization: `Bearer ${token}` };
    const invalid = await fetch(`${baseUrl}/v1/events?actorIdentifier=x`, { headers });
    expect(invalid.status).toBe(400);

    const batch = await fetch(
      `${baseUrl}/v1/producers/${producerId}/batches/${batchId}`,
      { headers },
    );
    expect(batch.status).toBe(200);
    expect(await batch.json()).toMatchObject({
      producerId,
      batchId,
      status: 'IN_PROGRESS',
      declaredTotal: 2,
      observedCount: 1,
      succeededCount: 1,
      failedCount: 0,
      missingCount: 1,
      overallOutcome: null,
      integrityIssues: [],
    });
  });
});
