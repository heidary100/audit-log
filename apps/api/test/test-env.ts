import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';

/**
 * Load environment files for tests. Vitest runs from apps/api, so the
 * repository-root .env (the documented source) is two directories up; the
 * legacy apps/api/.env is a fallback. dotenv never overrides variables that
 * the process (for example CI) already set.
 */
export function loadTestEnv(): void {
  loadEnv({
    path: [
      resolve(process.cwd(), '../../.env.operator'),
      resolve(process.cwd(), '../../.env'),
      resolve(process.cwd(), '.env'),
    ],
    quiet: true,
  });
}
