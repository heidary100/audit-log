import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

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
  ],
})
export class AppModule {}
