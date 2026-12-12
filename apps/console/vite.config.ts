import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import { assertBuildTarget } from './src/lib/build-guard.js';
import {
  mergeDevelopmentEnvironment,
  resolveApiProxyTarget,
  resolveDevServerHost,
} from './src/lib/dev-server-config.js';
import { applyDevelopmentFramingHeaders } from './src/lib/dev-security-headers.js';

const appRoot = fileURLToPath(new URL('.', import.meta.url));

/**
 * Port 5173 is occupied by an unrelated local container, so the console dev
 * server binds port 5174. The console always talks to a same-origin API: an
 * empty/relative `VITE_API_BASE_URL` makes the browser request `/v1/...` and
 * `/health`, which Vite proxies to the API.
 *
 * Host fallback: bind 127.0.0.1 and proxy to 127.0.0.1:3100. Container/Compose
 * overrides both through `DEV_SERVER_HOST=0.0.0.0` and
 * `DEV_API_PROXY_TARGET=http://api:3100`.
 *
 * Precedence (highest first): a defined process environment value (Compose),
 * the Vite-loaded `.env`/`.env.local` values, then the resolver defaults. The
 * repository-root `.env` is not an input because `loadEnv` reads `appRoot`.
 */
export default defineConfig(({ command, mode }) => {
  const fileEnv = loadEnv(mode, appRoot, '');
  const env = mergeDevelopmentEnvironment(fileEnv, process.env);
  // `vite build` must never inherit a development target from NODE_ENV/mode.
  assertBuildTarget(command, env);

  const devServerHost = resolveDevServerHost(env);
  const apiProxyTarget = resolveApiProxyTarget(env);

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
      host: devServerHost,
      port: 5174,
      strictPort: true,
      proxy: {
        '/v1': { target: apiProxyTarget, changeOrigin: true },
        '/health': { target: apiProxyTarget, changeOrigin: true },
      },
    },
  };
});
