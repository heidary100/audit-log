import { defineConfig } from 'vitest/config';

/**
 * Tests run against the tsc-emitted JavaScript in dist-test/ (see
 * tsconfig.test.json): TypeScript decorators compile to tslib helpers that
 * live in node_modules, so coverage measures first-party logic only, without
 * transform-injected helper branches (the OXC/esbuild decorator helpers emit
 * `typeof X === "undefined" ? Object : X` guards whose `Object` arm can never
 * execute — those made per-file 100% branch coverage unreachable).
 *
 * Source maps remap the report back to the .ts paths; coverage include /
 * exclude match the emitted .js files (excludeAfterRemap: false, the
 * vitest 5 default), while thresholds apply per remapped .ts file.
 */
export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: ['dist-test/src/**/*.spec.js', 'dist-test/test/**/*.{spec,e2e-spec}.js'],
    exclude: ['**/node_modules/**', 'dist-test/test/broker-disposable/**'],
    env: {
      NODE_ENV: 'test',
      PORT: '3100',
      // Runtime identity placeholders so AppModule validation is independent
      // of a developer .env and of CI-provided variables. Database-backed
      // assertions still skip unless the project roles/database are reachable.
      DATABASE_URL: 'postgresql://audit_app:ci-placeholder@127.0.0.1:5433/audit_logs',
      AMQP_CONSUMER_URL: 'amqp://audit-consumer-dev:ci-placeholder@127.0.0.1:5672',
      RABBITMQ_MAX_MESSAGE_SIZE: '1048576',
      // Keep tests independent of a developer .env that enables the
      // development-only global audit-read scope. Tests that exercise the
      // global policy set these values explicitly with `ignoreEnvFile: true`.
      AUDIT_READ_SCOPE: '',
      AUDIT_SYNTHETIC_DATA_ONLY: 'false',
      // Deterministic test-only cursor key material (32 zero bytes). Never a
      // development or production secret.
      AUDIT_CURSOR_HMAC_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      AUDIT_CURSOR_ACTIVE_KEY_ID: 'test-key-1',
    },
    coverage: {
      provider: 'v8',
      include: ['dist-test/src/**/*.js'],
      exclude: [
        'dist-test/src/**/*.spec.js',
        'dist-test/src/generated/**',
        'dist-test/test/broker-disposable/**',
      ],
      excludeAfterRemap: false,
      reporter: ['text', 'html'],
      thresholds: {
        statements: 100,
        lines: 100,
        functions: 100,
        branches: 100,
        perFile: true,
      },
    },
  },
});
