import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { assertBuildTarget } from './src/lib/build-guard.js';
import { applyDevelopmentFramingHeaders } from './src/lib/dev-security-headers.js';

const appRoot = fileURLToPath(new URL('.', import.meta.url));

/**
 * Port 5173 is occupied by an unrelated local container, so the console dev
 * server binds 127.0.0.1:5174. The console always talks to a same-origin API:
 * an empty/relative `VITE_API_BASE_URL` makes the browser request `/v1/...`
 * and `/health`, which Vite proxies to the local API at 127.0.0.1:3100.
 */
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, appRoot, '');
  // `vite build` must never inherit a development target from NODE_ENV/mode.
  assertBuildTarget(command, env);

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        // Development-only, path-scoped framing headers. HMR websocket and
        // inline dev scripts are untouched; the production gateway owns the
        // full CSP/HSTS/no-store policy (task 8.5).
        name: 'audit-console-development-framing-headers',
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            applyDevelopmentFramingHeaders(request, response, next);
          });
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      port: 5174,
      strictPort: true,
      proxy: {
        '/v1': { target: 'http://127.0.0.1:3100', changeOrigin: true },
        '/health': { target: 'http://127.0.0.1:3100', changeOrigin: true },
      },
    },
  };
});
