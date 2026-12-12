import { config as loadEnv } from 'dotenv';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Integration tests use the real project PostgreSQL URLs from the repository
// root .env; the unit-test config deliberately uses CI placeholders. The
// operator file wins over the runtime `.env`; the legacy per-app `apps/api/.env`
// is intentionally ignored.
loadEnv({
  path: [resolve(process.cwd(), '../../.env.operator'), resolve(process.cwd(), '../../.env')],
  quiet: true,
});

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['dist-test/test/integration/**/*.spec.js'],
    // Integration files share one project database and some touch catalogs
    // and roles; run them sequentially to avoid cross-file catalog races.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
    env: {
      // Deterministic test-only cursor key material (32 zero bytes).
      AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
    },
    coverage: {
      enabled: false,
    },
  },
});
