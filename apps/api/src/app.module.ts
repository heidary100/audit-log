import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';
import { validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { HttpModule } from './http/http.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { QueryModule } from './query/query.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // The documented API/consumer commands run with CWD `apps/api`, so the
      // repository-root `.env` is two directories up. The legacy
      // `apps/api/.env` is intentionally ignored, and operator credentials
      // (`.env.operator`) are never loaded by the runtime.
      envFilePath: resolve(process.cwd(), '../../.env'),
      validate: validateEnv,
      cache: true,
    }),
    PrismaModule,
    HealthModule,
    // Concrete `/v1` controllers MUST be registered before HttpModule's
    // `/v1` catch-all so Express matches them first; the fallback remains for
    // unknown paths and unsupported methods (401-before-405 still applies).
    QueryModule,
    HttpModule,
  ],
})
export class AppModule {}
