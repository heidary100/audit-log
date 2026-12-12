import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { AppEnv } from '../src/config/env.validation.js';
import { createCanonicalExpressAdapter } from '../src/http/express-adapter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { projectDatabaseUrl } from './project-database.js';
import { loadTestEnv } from './test-env.js';

// Load the repository-root .env (documented source) before CI fallbacks.
loadTestEnv();

// vitest.config.ts supplies the runtime identity placeholders before any
// module is loaded, so AppModule validation does not depend on a developer
// .env. Database-backed assertions skip until the project roles/DB exist.

/**
 * e2e-ish smoke test through the real HTTP stack (@nestjs/testing +
 * platform-express). Database-independent endpoints are always asserted;
 * /health/ready's 200 path is asserted against the live project PostgreSQL
 * and skips cleanly when that database is not available.
 */
describe('App (e2e-ish)', () => {
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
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
    await app.close();
  });

  it('GET /health/live answers 200 {status:"ok"}', async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('GET /health/ready answers 200 when the project PostgreSQL is reachable', async (context) => {
    const config = app.get<ConfigService<AppEnv, true>>(ConfigService);
    const databaseUrl = config.get('DATABASE_URL', { infer: true });
    if (projectDatabaseUrl(databaseUrl) === undefined) {
      context.skip(
        'DATABASE_URL does not point at the project PostgreSQL (127.0.0.1:5433/audit_logs)',
      );
      return;
    }

    // Preflight the dependency first: a failed readiness response is only
    // skipped for an actually unreachable database, never for a live one.
    try {
      await app.get(PrismaService).$queryRaw`SELECT 1`;
    } catch (error) {
      context.skip(`Project PostgreSQL not reachable (${(error as Error).message})`);
      return;
    }

    const res = await fetch(`${baseUrl}/health/ready`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ status: 'ok' });
  }, 15000);

  it('GET /metrics exposes the documented bounded-label metrics', async () => {
    const res = await fetch(`${baseUrl}/metrics`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    const body = await res.text();
    expect(body).toContain('audit_ingest_messages_total{result="accepted"} 0');
    expect(body).toContain('audit_ingest_rejections_total{reason="MALFORMED_JSON"} 0');
    expect(body).toContain('audit_ingest_paused 0');
    expect(body).toContain('audit_rejection_store_rows 0');
    expect(body).toContain('audit_process_uptime_seconds');
    expect(body).toContain(
      'audit_query_requests_total{resource="events",status="200",outcome="success"} 0',
    );
    expect(body).toContain('audit_auth_failures_total{reason="missing_token"} 0');
    expect(body).toContain('audit_query_rate_limited_total 0');
  });
});
