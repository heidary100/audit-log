import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AppEnv } from './config/env.validation.js';
import { assertRuntimeTransactionTimeout } from './config/transaction-timeout.js';
import { AppModule } from './app.module.js';
import { Prisma } from './generated/prisma/client.js';
import { createCanonicalExpressAdapter } from './http/express-adapter.js';
import { PrismaService } from './prisma/prisma.service.js';

const DEFAULT_PORT = 3100;
const DEFAULT_HOST = '127.0.0.1';

async function bootstrap(): Promise<void> {
  // Apply canonical routing settings before Nest registers controller routes.
  // This is the first defense against mixed-case/trailing-slash aliases; the
  // default-deny guards are the second.
  const adapter = createCanonicalExpressAdapter();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, adapter);
  // Zero-dependency fingerprinting hardening; the `/v1` response security
  // headers (and opt-in HSTS) are applied by ResponseHeadersMiddleware.
  app.disable('x-powered-by');
  // Registers SIGINT/SIGTERM handlers that close the app and trigger
  // onModuleDestroy hooks (PrismaClient $disconnect).
  app.enableShutdownHooks();

  const config = app.get(ConfigService<AppEnv, true>);
  const port = config.get('PORT', { infer: true }) ?? DEFAULT_PORT;
  const host = config.get('HOST', { infer: true }) ?? DEFAULT_HOST;

  // Startup proof for the visibility horizon (R-09 values are proposed, not
  // decided): the configured lag must strictly exceed the maximum ingestion
  // transaction duration, and PostgreSQL must report a non-zero value no
  // greater than that maximum on the runtime connection.
  const prisma = app.get(PrismaService);
  await assertRuntimeTransactionTimeout(
    {
      lagSeconds: config.get('INGEST_VISIBILITY_LAG_SECONDS', { infer: true }),
      transactionTimeoutMs: config.get('INGEST_TRANSACTION_TIMEOUT_MS', { infer: true }),
    },
    async () =>
      prisma.$queryRaw<ReadonlyArray<Record<string, unknown>>>(
        Prisma.sql`SELECT current_setting('server_version_num')::int AS server_version_num, current_setting('transaction_timeout', true) AS transaction_timeout, current_setting('statement_timeout', true) AS statement_timeout, current_setting('idle_in_transaction_session_timeout', true) AS idle_in_transaction_session_timeout`,
      ),
  );

  await app.listen(port, host);
  Logger.log(`Admin Audit Logging API listening on http://${host}:${port}`, 'Bootstrap');
}

/**
 * Entry point. A failed bootstrap is logged once (structured, with the stack
 * when available) and marks the process as failed without masking the error
 * with an unhandled rejection.
 */
async function main(): Promise<void> {
  try {
    await bootstrap();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    Logger.error({ message: 'Application bootstrap failed', error: message }, stack, 'Bootstrap');
    process.exitCode = 1;
  }
}

// Exported for the bootstrap unit tests (src/main.spec.ts).
export { bootstrap, main };

void main();
