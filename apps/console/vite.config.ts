import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Port 5173 is occupied by an unrelated local container, so the console dev
 * server binds 127.0.0.1:5174. The `/v1` and `/health` proxies are provided so
 * a same-origin `VITE_API_BASE_URL` (empty string) also works; by default the
 * API client talks to http://127.0.0.1:3100 directly.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: {
      '/v1': { target: 'http://127.0.0.1:3100', changeOrigin: true },
      '/health': { target: 'http://127.0.0.1:3100', changeOrigin: true },
    },
  },
});
