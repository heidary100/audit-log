import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createConsoleServer, readConfig } from './server.mjs';

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.equal(typeof address, 'object');
  return `http://127.0.0.1:${address.port}`;
}

async function close(server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

/**
 * Send a raw request-target. `fetch` normalizes URLs and cannot reproduce an
 * absolute-form or network-path target, so the proxy host-override regressions
 * use `node:http` with the exact `path` value.
 */
function rawGet(origin, rawTarget, headers = {}) {
  const { hostname, port } = new URL(origin);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { hostname, port, method: 'GET', path: rawTarget, headers },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => {
          resolve({ status: response.statusCode, headers: response.headers, body });
        });
      },
    );
    request.on('error', reject);
    request.end();
  });
}

describe('production console server', () => {
  let distDir;
  let upstream;
  let upstreamOrigin;
  let consoleServer;
  let consoleOrigin;
  const seen = [];

  before(async () => {
    distDir = await mkdtemp(join(tmpdir(), 'audit-console-dist-'));
    await mkdir(join(distDir, 'assets'));
    await writeFile(
      join(distDir, 'index.html'),
      '<!doctype html><html lang="fa" dir="rtl"><body><div id="root"></div></body></html>',
    );
    await writeFile(join(distDir, 'assets', 'app-abc123.js'), 'console.log(1);');
    await writeFile(join(distDir, 'assets', 'app-abc123.css'), 'body{}');
    await writeFile(
      join(distDir, 'silent-check-sso.html'),
      '<!doctype html><html><body></body></html>',
    );
    await writeFile(join(distDir, 'silent-check-sso.js'), 'window.parent.postMessage(1);');

    upstream = createServer((request, response) => {
      seen.push({
        url: request.url,
        authorization: request.headers.authorization,
        cookie: request.headers.cookie,
        host: request.headers.host,
      });
      if (request.url === '/v1/unauthorized') {
        response.writeHead(401, {
          'content-type': 'application/json',
          'www-authenticate': 'Bearer realm="audit"',
        });
        response.end('{"error":"unauthorized"}');
        return;
      }
      if (request.url?.startsWith('/health/')) {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('ready');
        return;
      }
      if (request.url?.startsWith('/v1/')) {
        response.writeHead(200, {
          'content-type': 'application/json',
          'set-cookie': 'session=leak',
          'x-powered-by': 'Express',
          'x-request-id': 'req-1',
        });
        response.end(
          JSON.stringify({
            url: request.url,
            authorization: request.headers.authorization ?? null,
          }),
        );
        return;
      }
      response.writeHead(404);
      response.end('missing');
    });
    upstreamOrigin = await listen(upstream);

    const config = {
      ...readConfig({
        PORT: '8080',
        HOST: '127.0.0.1',
        API_UPSTREAM: upstreamOrigin,
        KEYCLOAK_ORIGIN: 'https://sso.audit.test',
      }),
      distDir,
    };
    consoleServer = createConsoleServer(config);
    consoleOrigin = await listen(consoleServer);
  });

  after(async () => {
    await close(consoleServer);
    await close(upstream);
    await rm(distDir, { recursive: true, force: true });
  });

  it('serves the SPA document with production security headers', async () => {
    const response = await fetch(`${consoleOrigin}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('strict-transport-security'), null);
    const csp = response.headers.get('content-security-policy');
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /connect-src 'self' https:\/\/sso\.audit\.test/);
    assert.match(csp, /frame-src 'self' https:\/\/sso\.audit\.test/);
    assert.match(csp, /form-action 'self' https:\/\/sso\.audit\.test/);
    assert.match(csp, /object-src 'none'/);
    assert.equal(await response.text(), await (await fetch(`${consoleOrigin}/`)).text());
  });

  it('restricts frame-src, connect-src and form-action to self when KEYCLOAK_ORIGIN is unset', async () => {
    const server = createConsoleServer({
      ...readConfig({ HOST: '127.0.0.1', PORT: '8080', API_UPSTREAM: upstreamOrigin }),
      distDir,
    });
    const origin = await listen(server);
    try {
      const response = await fetch(`${origin}/`);
      assert.equal(response.status, 200);
      const csp = response.headers.get('content-security-policy');
      assert.match(csp, /connect-src 'self';/);
      assert.match(csp, /frame-src 'self';/);
      assert.match(csp, /form-action 'self';/);
    } finally {
      await close(server);
    }
  });

  it('falls back to index.html for extensionless application routes', async () => {
    const response = await fetch(`${consoleOrigin}/events/11111111-1111-4111-8111-111111111111`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(await response.text(), /dir="rtl"/);
  });

  it('serves hashed assets with immutable caching and the right MIME type', async () => {
    const js = await fetch(`${consoleOrigin}/assets/app-abc123.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /text\/javascript/);
    assert.equal(
      js.headers.get('cache-control'),
      'public, max-age=31536000, immutable',
    );

    const css = await fetch(`${consoleOrigin}/assets/app-abc123.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
  });

  it('serves the silent-check page with same-origin framing', async () => {
    const html = await fetch(`${consoleOrigin}/silent-check-sso.html`);
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'self'/);

    const script = await fetch(`${consoleOrigin}/silent-check-sso.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /text\/javascript/);
  });

  it('returns 404 for a missing file and 400 for traversal', async () => {
    const missing = await fetch(`${consoleOrigin}/assets/missing.js`);
    assert.equal(missing.status, 404);

    const traversal = await fetch(
      `${consoleOrigin}/..%2f..%2fetc%2fpasswd`,
    );
    assert.equal(traversal.status, 400);

    const malformed = await fetch(`${consoleOrigin}/%E0%A4%A`);
    assert.equal(malformed.status, 400);
  });

  it('rejects unsafe methods and answers HEAD without a body', async () => {
    const post = await fetch(`${consoleOrigin}/events`, { method: 'POST' });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');

    const head = await fetch(`${consoleOrigin}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.ok(Number(head.headers.get('content-length')) > 0);
    assert.equal(await head.text(), '');
  });

  it('proxies /v1 without caching, cookies or secrets', async () => {
    const response = await fetch(
      `${consoleOrigin}/v1/events?limit=5&requestId=secret`,
      {
        headers: {
          authorization: 'Bearer test-token',
          cookie: 'browser-cookie=value',
        },
      },
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.headers.get('x-request-id'), 'req-1');

    const body = await response.json();
    assert.equal(body.url, '/v1/events?limit=5&requestId=secret');
    assert.equal(body.authorization, 'Bearer test-token');

    const upstreamRequest = seen.at(-1);
    assert.equal(upstreamRequest.host, new URL(upstreamOrigin).host);
    assert.equal(upstreamRequest.cookie, undefined);
  });

  it('preserves authorization challenge headers and proxies health', async () => {
    const unauthorized = await fetch(`${consoleOrigin}/v1/unauthorized`);
    assert.equal(unauthorized.status, 401);
    assert.equal(
      unauthorized.headers.get('www-authenticate'),
      'Bearer realm="audit"',
    );

    const health = await fetch(`${consoleOrigin}/health/ready`);
    assert.equal(health.status, 200);
    assert.equal(await health.text(), 'ready');
  });

  it('adds HSTS only for a secure request', async () => {
    const https = await fetch(`${consoleOrigin}/`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    assert.equal(
      https.headers.get('strict-transport-security'),
      'max-age=31536000; includeSubDomains',
    );
  });

  it('rejects network-path and absolute-form targets without proxying', async () => {
    const beforeCount = seen.length;

    const networkPath = await rawGet(consoleOrigin, '//evil.example/v1/events', {
      authorization: 'Bearer attacker-token',
    });
    assert.equal(networkPath.status, 400);
    assert.equal(await networkPath.body, 'Bad Request\n');

    const networkPathHealth = await rawGet(
      consoleOrigin,
      '//evil.example/health/ready',
      { authorization: 'Bearer attacker-token' },
    );
    assert.equal(networkPathHealth.status, 400);
    assert.equal(await networkPathHealth.body, 'Bad Request\n');

    const absoluteForm = await rawGet(
      consoleOrigin,
      'http://evil.example/v1/events',
      { authorization: 'Bearer attacker-token' },
    );
    assert.equal(absoluteForm.status, 400);

    const asterisk = await rawGet(consoleOrigin, '*');
    assert.equal(asterisk.status, 400);

    // WHATWG URL treats a leading backslash like a slash; reject it raw too.
    const backslash = await rawGet(
      consoleOrigin,
      '/\\evil.example/v1/events',
      { authorization: 'Bearer attacker-token' },
    );
    assert.equal(backslash.status, 400);

    // No upstream request was made and no credential was forwarded anywhere.
    assert.equal(seen.length, beforeCount);
    assert.equal(
      seen.some((entry) => entry.authorization === 'Bearer attacker-token'),
      false,
    );
  });

  it('still proxies a raw origin-form target', async () => {
    const response = await rawGet(consoleOrigin, '/v1/events?limit=1', {
      authorization: 'Bearer test-token',
    });
    assert.equal(response.status, 200);
    const body = JSON.parse(response.body);
    assert.equal(body.url, '/v1/events?limit=1');
    assert.equal(body.authorization, 'Bearer test-token');
    assert.equal(seen.at(-1).host, new URL(upstreamOrigin).host);
  });
});

describe('production console server configuration', () => {
  it('defaults the bind address, port and upstream', () => {
    const config = readConfig({});
    assert.equal(config.host, '0.0.0.0');
    assert.equal(config.port, 8080);
    assert.equal(config.upstream, 'http://api:3100');
    assert.equal(config.keycloakOrigin, null);
  });

  it('accepts explicit environment values', () => {
    assert.deepEqual(
      readConfig({
        HOST: '127.0.0.1',
        PORT: '9090',
        API_UPSTREAM: 'https://api.example.internal/',
        KEYCLOAK_ORIGIN: 'https://sso.example.internal/',
      }),
      {
        host: '127.0.0.1',
        port: 9090,
        upstream: 'https://api.example.internal',
        keycloakOrigin: 'https://sso.example.internal',
        distDir: readConfig({}).distDir,
      },
    );
  });

  it('rejects invalid values with a sanitized error', () => {
    assert.throws(() => readConfig({ PORT: '0' }), /PORT/);
    assert.throws(() => readConfig({ PORT: 'abc' }), /PORT/);
    assert.throws(() => readConfig({ HOST: '  ' }), /HOST/);
    assert.throws(() => readConfig({ API_UPSTREAM: 'ftp://api' }), /API_UPSTREAM/);
    assert.throws(
      () => readConfig({ API_UPSTREAM: 'http://user:pass@api:3100' }),
      /API_UPSTREAM/,
    );
    assert.throws(
      () => readConfig({ API_UPSTREAM: 'http://api:3100/prefix' }),
      /API_UPSTREAM/,
    );
    assert.throws(
      () => readConfig({ API_UPSTREAM: 'http://api:3100?x=1' }),
      /API_UPSTREAM/,
    );
    assert.throws(
      () => readConfig({ KEYCLOAK_ORIGIN: 'https://sso.example/path' }),
      /KEYCLOAK_ORIGIN/,
    );
  });

  it('returns 502 when the upstream is unavailable', async () => {
    const dead = createServer((_request, response) => response.end());
    const deadOrigin = await listen(dead);
    await close(dead);

    const config = {
      ...readConfig({
        API_UPSTREAM: deadOrigin,
        KEYCLOAK_ORIGIN: 'https://sso.audit.test',
      }),
      distDir: join(tmpdir(), 'audit-console-dist-unused'),
    };
    const server = createConsoleServer(config);
    const origin = await listen(server);
    try {
      const response = await fetch(`${origin}/v1/events`);
      assert.equal(response.status, 502);
      assert.equal(await response.text(), 'Bad Gateway\n');
    } finally {
      await close(server);
    }
  });
});
