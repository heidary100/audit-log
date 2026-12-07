import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { HttpModule } from './http/http.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { QueryModule } from './query/query.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // The repository-root .env is the documented source. `apps/api` is the
      // process CWD for `nest build` / `pnpm start`; the second path keeps the
      // same startup working when the process is launched from the root.
      envFilePath: ['../../.env', '.env'],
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
