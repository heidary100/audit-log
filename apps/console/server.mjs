#!/usr/bin/env node
/**
 * Production static/SPA server for the read-only audit console.
 *
 * This file is intentionally dependency-free and is the only server-side file
 * copied into the production image. It never starts Vite: it serves the built
 * `dist/` directory, falls back to `index.html` for application routes and
 * proxies the same-origin `/v1` and `/health` paths to `API_UPSTREAM`.
 *
 * Runtime configuration is non-secret:
 *   HOST              bind address (default 0.0.0.0)
 *   PORT              listen port (default 8080)
 *   API_UPSTREAM      absolute http(s) API origin (default http://api:3100)
 *   KEYCLOAK_ORIGIN   optional public Keycloak origin allowed by the CSP
 *
 * No request/response bodies, tokens, cookies or query strings are logged.
 */
import { readFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { extname, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const DEFAULT_DIST_DIR = fileURLToPath(new URL('./dist/', import.meta.url));
const DEFAULT_PORT = 8080;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_API_UPSTREAM = 'http://api:3100';
const UPSTREAM_TIMEOUT_MS = 15_000;

const HSTS_VALUE = 'max-age=31536000; includeSubDomains';

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.webmanifest', 'application/manifest+json'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
]);

const SILENT_CHECK_PATHS = new Set([
  '/silent-check-sso.html',
  '/silent-check-sso.js',
]);

const FORWARDED_REQUEST_HEADERS = [
  'authorization',
  'accept',
  'accept-language',
  'content-type',
  'x-request-id',
  'traceparent',
  'tracestate',
];

const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'content-length',
  'www-authenticate',
  'retry-after',
  'x-request-id',
  'etag',
  'last-modified',
];

function fail(message) {
  throw new Error(message);
}

function parsePort(raw) {
  if (!/^[0-9]{1,5}$/.test(raw)) {
    fail('PORT must be an integer between 1 and 65535');
  }
  const port = Number(raw);
  if (port < 1 || port > 65535) {
    fail('PORT must be an integer between 1 and 65535');
  }
  return port;
}

function parseHost(raw) {
  const host = raw.trim();
  if (host.length === 0 || /[\s\u0000-\u001f]/.test(host)) {
    fail('HOST must be a non-empty bind address without whitespace');
  }
  return host;
}

function parseUpstream(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail('API_UPSTREAM must be an absolute http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('API_UPSTREAM must use http or https');
  }
  if (url.username !== '' || url.password !== '') {
    fail('API_UPSTREAM must not contain credentials');
  }
  if (url.search !== '' || url.hash !== '') {
    fail('API_UPSTREAM must not contain a query string or fragment');
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    fail('API_UPSTREAM must not contain a path');
  }
  return url.origin;
}

function parseKeycloakOrigin(raw) {
  if (raw === undefined || raw.trim() === '') return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail('KEYCLOAK_ORIGIN must be an absolute http(s) origin');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('KEYCLOAK_ORIGIN must use http or https');
  }
  if (url.username !== '' || url.password !== '') {
    fail('KEYCLOAK_ORIGIN must not contain credentials');
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    fail('KEYCLOAK_ORIGIN must be an origin without a path, query or fragment');
  }
  return url.origin;
}

/**
 * Resolve and validate runtime configuration. Errors name the variable and
 * never echo a credential-bearing value.
 */
export function readConfig(env = process.env) {
  return {
    host: parseHost(env.HOST ?? DEFAULT_HOST),
    port: parsePort(env.PORT ?? String(DEFAULT_PORT)),
    upstream: parseUpstream(env.API_UPSTREAM ?? DEFAULT_API_UPSTREAM),
    keycloakOrigin: parseKeycloakOrigin(env.KEYCLOAK_ORIGIN),
    distDir: DEFAULT_DIST_DIR,
  };
}

function documentCsp(keycloakOrigin) {
  const sources = ["'self'"];
  if (keycloakOrigin !== null) sources.push(keycloakOrigin);
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${sources.join(' ')}`,
    `frame-src ${sources.join(' ')}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    `form-action ${sources.join(' ')}`,
    "object-src 'none'",
  ].join('; ');
}

const SILENT_CHECK_CSP =
  "default-src 'none'; script-src 'self'; frame-ancestors 'self'; base-uri 'none'";

function isSecureRequest(request) {
  if (request.socket !== null && request.socket.encrypted === true) return true;
  const forwarded = request.headers['x-forwarded-proto'];
  const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return typeof value === 'string' && value.split(',')[0].trim() === 'https';
}

function securityHeaders(config, request, silentCheck) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy':
      'camera=(), microphone=(), geolocation=(), payment=()',
    'X-Frame-Options': silentCheck ? 'SAMEORIGIN' : 'DENY',
    'Content-Security-Policy': silentCheck
      ? SILENT_CHECK_CSP
      : documentCsp(config.keycloakOrigin),
  };
  if (isSecureRequest(request)) {
    headers['Strict-Transport-Security'] = HSTS_VALUE;
  }
  return headers;
}

function writeResponse(response, status, headers, body) {
  response.writeHead(status, headers);
  response.end(body);
}

function sendText(request, response, config, status, message, extra = {}) {
  const body = Buffer.from(`${message}\n`, 'utf8');
  writeResponse(
    response,
    status,
    {
      ...securityHeaders(config, request, false),
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': body.byteLength,
      'Cache-Control': 'no-store',
      ...extra,
    },
    request.method === 'HEAD' ? undefined : body,
  );
}

function methodAllowed(request, response, config) {
  if (request.method === 'GET' || request.method === 'HEAD') return true;
  sendText(
    request,
    response,
    config,
    405,
    'Method Not Allowed',
    { Allow: 'GET, HEAD' },
  );
  return false;
}

function contentTypeFor(filePath) {
  return MIME_TYPES.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream';
}

function cacheControlFor(pathname, filePath) {
  if (filePath.endsWith('index.html')) return 'no-store';
  if (SILENT_CHECK_PATHS.has(pathname)) return 'no-store';
  if (pathname.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'no-cache';
}

/**
 * Resolve a URL pathname to a file inside `distDir`. Returns `null` for an
 * encoded, NUL, backslash or dot-segment path that must not be served.
 */
function resolveStaticPath(distDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\u0000') || decoded.includes('\\')) return null;
  if (decoded.split('/').includes('..')) return null;

  const relative = decoded.replace(/^\/+/, '');
  const root = resolve(distDir);
  const candidate = resolve(root, relative === '' ? 'index.html' : relative);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    return null;
  }
  return candidate;
}

async function tryReadFile(filePath) {
  try {
    return await readFile(filePath);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR' || error.code === 'ENOTDIR') {
      return null;
    }
    throw error;
  }
}

function sendFile(request, response, config, filePath, pathname) {
  return tryReadFile(filePath).then((body) => {
    if (body === null) return false;
    const silentCheck = SILENT_CHECK_PATHS.has(pathname);
    response.writeHead(200, {
      ...securityHeaders(config, request, silentCheck),
      'Content-Type': contentTypeFor(filePath),
      'Content-Length': body.byteLength,
      'Cache-Control': cacheControlFor(pathname, filePath),
    });
    response.end(request.method === 'HEAD' ? undefined : body);
    return true;
  });
}

async function handleStatic(request, response, config, pathname) {
  const filePath = resolveStaticPath(config.distDir, pathname);
  if (filePath === null) {
    await sendText(request, response, config, 400, 'Bad Request');
    return;
  }

  if (await sendFile(request, response, config, filePath, pathname)) return;

  // SPA fallback for extensionless application routes. A missing hashed asset
  // (or any other file-like path) stays a 404 instead of returning HTML.
  if (extname(pathname) === '') {
    const indexPath = resolve(config.distDir, 'index.html');
    if (await sendFile(request, response, config, indexPath, '/')) return;
  }
  await sendText(request, response, config, 404, 'Not Found');
}

/**
 * Origin-form request-target guard.
 *
 * A reverse proxy must never let the caller choose the upstream origin. Node's
 * server exposes the raw request target, which may be absolute-form
 * (`http://evil.example/v1/events`), network-path (`//evil.example/...`) or an
 * asterisk. WHATWG URL parsing also treats a leading backslash like a slash,
 * so `/\evil.example/...` would resolve to a different host. Only a target
 * that starts with exactly one `/`, has no backslash and no control characters
 * is accepted; everything else is rejected before routing.
 */
function isOriginFormTarget(target) {
  return (
    typeof target === 'string' &&
    target.startsWith('/') &&
    !target.startsWith('//') &&
    !target.includes('\\') &&
    !/[\u0000-\u0020\u007f]/.test(target)
  );
}

function proxyRequest(request, response, config, url) {
  let target;
  try {
    target = new URL(`${url.pathname}${url.search}`, config.upstream);
  } catch {
    sendText(request, response, config, 400, 'Bad Request');
    return;
  }
  // Defense in depth: the caller-controlled target must never change origin.
  if (target.origin !== config.upstream) {
    sendText(request, response, config, 400, 'Bad Request');
    return;
  }

  const headers = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers[name];
    if (typeof value === 'string') headers[name] = value;
  }
  headers.host = target.host;

  const transport = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const upstreamRequest = transport(
    target,
    { method: request.method, headers, timeout: UPSTREAM_TIMEOUT_MS },
    (upstreamResponse) => {
      const responseHeaders = {
        ...securityHeaders(config, request, false),
        'Cache-Control': 'no-store',
      };
      for (const name of FORWARDED_RESPONSE_HEADERS) {
        const value = upstreamResponse.headers[name];
        if (typeof value === 'string') responseHeaders[name] = value;
      }
      response.writeHead(upstreamResponse.statusCode ?? 502, responseHeaders);
      upstreamResponse.pipe(response);
    },
  );

  upstreamRequest.on('timeout', () => {
    upstreamRequest.destroy(new Error('upstream timeout'));
  });
  upstreamRequest.on('error', () => {
    if (!response.headersSent) {
      sendText(request, response, config, 502, 'Bad Gateway');
      return;
    }
    response.destroy();
  });
  request.on('aborted', () => upstreamRequest.destroy());
  response.on('close', () => upstreamRequest.destroy());
  request.pipe(upstreamRequest);
}

async function handleRequest(request, response, config) {
  if (!isOriginFormTarget(request.url)) {
    await sendText(request, response, config, 400, 'Bad Request');
    return;
  }
  if (!methodAllowed(request, response, config)) return;

  let url;
  try {
    url = new URL(request.url, 'http://console.invalid');
  } catch {
    await sendText(request, response, config, 400, 'Bad Request');
    return;
  }
  if (url.origin !== 'http://console.invalid') {
    await sendText(request, response, config, 400, 'Bad Request');
    return;
  }

  const pathname = url.pathname;
  if (
    pathname === '/v1' ||
    pathname.startsWith('/v1/') ||
    pathname === '/health' ||
    pathname.startsWith('/health/')
  ) {
    proxyRequest(request, response, config, url);
    return;
  }

  await handleStatic(request, response, config, pathname);
}

/** Create the HTTP server without binding it (used by tests and main). */
export function createConsoleServer(config) {
  return createServer((request, response) => {
    handleRequest(request, response, config).catch(() => {
      if (!response.headersSent) {
        sendText(request, response, config, 500, 'Internal Server Error');
        return;
      }
      response.destroy();
    });
  });
}

function isMainModule() {
  const entry = process.argv[1];
  return entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url);
}

function start() {
  let config;
  try {
    config = readConfig();
  } catch (error) {
    console.error(`console server configuration error: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  const server = createConsoleServer(config);
  if (config.keycloakOrigin === null) {
    console.error(
      'console server warning: KEYCLOAK_ORIGIN is not set; the CSP connect-src allows only the console origin. Set the public Keycloak origin when browser token requests are enabled.',
    );
  }
  server.on('error', (error) => {
    console.error(`console server error: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () => {
    console.error(
      `console server listening on ${config.host}:${String(config.port)}`,
    );
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`console server shutting down (${signal})`);
    const force = setTimeout(() => {
      server.closeAllConnections();
      process.exit(0);
    }, 10_000);
    force.unref();
    server.close(() => {
      clearTimeout(force);
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (isMainModule()) start();
