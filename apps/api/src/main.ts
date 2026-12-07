import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AppEnv } from './config/env.validation.js';
import { AppModule } from './app.module.js';

const DEFAULT_PORT = 3100;
const HOST = '127.0.0.1';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Zero-dependency fingerprinting hardening; full security headers (helmet)
  // remain a Phase 5 item.
  app.disable('x-powered-by');
  // Registers SIGINT/SIGTERM handlers that close the app and trigger
  // onModuleDestroy hooks (PrismaClient $disconnect).
  app.enableShutdownHooks();

  const config = app.get(ConfigService<AppEnv, true>);
  const port = config.get('PORT', { infer: true }) ?? DEFAULT_PORT;

  await app.listen(port, HOST);
  Logger.log(`Admin Audit Logging API listening on http://${HOST}:${port}`, 'Bootstrap');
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
