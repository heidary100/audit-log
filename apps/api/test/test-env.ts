import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';

/**
 * Load the runtime environment for tests. Vitest runs from apps/api, so the
 * repository-root `.env` (the documented runtime source) is two directories up.
 * The legacy `apps/api/.env` is intentionally ignored, and `.env.operator` is
 * never loaded: runtime e2e/Prisma tests must not receive operator credentials.
 * dotenv never overrides variables that the process (for example CI) already
 * set.
 */
export function loadTestEnv(): void {
  loadEnv({
    path: resolve(process.cwd(), '../../.env'),
    quiet: true,
  });
}
