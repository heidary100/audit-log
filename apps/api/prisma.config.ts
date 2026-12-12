import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';
import { selectPrismaDatasourceUrl } from './src/config/prisma-url.js';

// Resolve env files from this file's location, never from the process CWD, so
// the Prisma CLI works both from apps/api and from the repository root. The
// operator file wins over the repository-root runtime `.env`; the legacy
// per-app `apps/api/.env` is intentionally ignored.
const appDir = dirname(fileURLToPath(import.meta.url));
loadEnv({
  path: [resolve(appDir, '../../.env.operator'), resolve(appDir, '../../.env')],
  quiet: true,
});

// Migration commands use DATABASE_MIGRATION_URL only (no runtime fallback).
// `prisma generate` may use the runtime URL when no migration URL is set.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: selectPrismaDatasourceUrl(process.argv.slice(2), process.env),
  },
});
