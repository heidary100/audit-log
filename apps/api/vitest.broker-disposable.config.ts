import { defineConfig } from 'vitest/config';

/**
 * Isolated RabbitMQ 4.4.1 acceptance suite. It is deliberately NOT part of the
 * normal unit or integration config, never loads `.env`/`.env.operator`, and
 * refuses to run unless the environment token and container label prove the
 * disposable container (see test/broker-disposable/guard.ts).
 */
export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['dist-test/test/broker-disposable/**/*.spec.js'],
    fileParallelism: false,
    testTimeout: 40_000,
    hookTimeout: 30_000,
    coverage: {
      enabled: false,
    },
  },
});
