import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { defineConfig, env } from 'prisma/config';

// Resolve env files from this file's location, never from the process CWD, so
// the Prisma CLI works both from apps/api and from the repository root. The
// repository-root .env is the documented source; apps/api/.env is only a
// legacy per-app fallback and is not required.
const appDir = dirname(fileURLToPath(import.meta.url));
loadEnv({
  path: [resolve(appDir, '../../.env'), resolve(appDir, '.env')],
  quiet: true,
});

// Prisma 7 requires the datasource URL in the CLI config (driver adapters
// carry it at runtime instead of schema.prisma). `env('DATABASE_URL')` reads
// the process environment after the root .env has been loaded above.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: env('DATABASE_URL'),
  },
});
