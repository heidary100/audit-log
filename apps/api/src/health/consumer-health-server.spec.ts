import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONSUMER_HEALTH_PROBE_TIMEOUT_MS,
  createConsumerHealthRequestHandler,
  createConsumerHealthServer,
} from './consumer-health-server.js';
import { ingestPaused, metricsRegistry } from '../metrics/metrics.registry.js';
import type { Queryable } from '../persistence/queryable.js';

interface FakeResponseState {
  statusCode: number;
  headers: Record<string, string | number | readonly string[]>;
  body: string;
}

function fakeResponse(): { response: ServerResponse; state: FakeResponseState } {
  const state: FakeResponseState = { statusCode: 200, headers: {}, body: '' };
  const response = {
    get statusCode(): number {
      return state.statusCode;
    },
    set statusCode(value: number) {
      state.statusCode = value;
    },
    setHeader(name: string, value: string | number | readonly string[]): void {
      state.headers[name] = value;
    },
    end(body?: string): void {
      state.body = body ?? '';
    },
  } as unknown as ServerResponse;
  return { response, state };
}

function fakeRequest(url: string): IncomingMessage {
  return { url } as IncomingMessage;
}

function databaseWith(
  query: () => Promise<{ rows: unknown[]; rowCount: number }>,
): Queryable {
  return { query } as unknown as Queryable;
}

function options(overrides: Partial<Parameters<typeof createConsumerHealthRequestHandler>[0]> = {}) {
  return {
    host: '127.0.0.1' as const,
    port: 3101,
    database: databaseWith(async () => ({ rows: [{ '?column?': 1 }], rowCount: 1 })),
    isInitialized: (): boolean => true,
    ...overrides,
  };
}

async function get(
  port: number,
  path: string,
): Promise<{ status: number; body: string; contentType: string | undefined }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { host: '127.0.0.1', port, path, method: 'GET', agent: false },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            body,
            contentType: response.headers['content-type'],
          });
        });
      },
    );
    request.on('error', reject);
    request.end();
  });
}

afterEach(() => {
  vi.useRealTimers();
  ingestPaused.set(0);
});

describe('createConsumerHealthRequestHandler', () => {
  it('GET /health/live returns 200 without touching the database or initialization state', async () => {
    const query = vi.fn();
    const isInitialized = vi.fn(() => false);
    const handler = createConsumerHealthRequestHandler(
      options({
        database: { query } as unknown as Queryable,
        isInitialized,
      }),
    );
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/health/live'), response);

    expect(state.statusCode).toBe(200);
    expect(state.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(state.body)).toEqual({ status: 'ok' });
    expect(query).not.toHaveBeenCalled();
    expect(isInitialized).not.toHaveBeenCalled();
  });

  it('GET /health/ready returns 200 when the consumer is initialized and SELECT 1 succeeds', async () => {
    const query = vi.fn(async () => ({ rows: [{ '?column?': 1 }], rowCount: 1 }));
    const handler = createConsumerHealthRequestHandler(
      options({ database: databaseWith(query) }),
    );
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/health/ready'), response);

    expect(query).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledWith('SELECT 1');
    expect(state.statusCode).toBe(200);
    expect(state.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(state.body)).toEqual({ status: 'ok' });
  });

  it('requires a verified policy attestation before reporting ready', async () => {
    const query = vi.fn(async () => ({ rows: [{ '?column?': 1 }], rowCount: 1 }));
    const ready = createConsumerHealthRequestHandler(
      options({
        database: databaseWith(query),
        isPolicyAttested: () => true,
      }),
    );
    const readyResponse = fakeResponse();
    await ready(fakeRequest('/health/ready'), readyResponse.response);
    expect(readyResponse.state.statusCode).toBe(200);

    const notAttested = createConsumerHealthRequestHandler(
      options({
        database: databaseWith(query),
        isPolicyAttested: () => false,
      }),
    );
    const { response, state } = fakeResponse();
    await notAttested(fakeRequest('/health/ready'), response);
    expect(query).toHaveBeenCalledOnce();
    expect(state.statusCode).toBe(503);
    expect(JSON.parse(state.body)).toEqual({
      type: 'about:blank',
      title: 'Policy attestation unresolved',
      status: 503,
      detail:
        'Readiness probe failed: the policy-attestation startup gate has not produced a verified success.',
    });
  });

  it('reports ready only when initialization and policy attestation are both true', async () => {
    const query = vi.fn(async () => ({ rows: [{ '?column?': 1 }], rowCount: 1 }));
    const notInitialized = createConsumerHealthRequestHandler(
      options({
        database: databaseWith(query),
        isInitialized: () => false,
        isPolicyAttested: () => true,
      }),
    );
    const notInitializedResponse = fakeResponse();
    await notInitialized(
      fakeRequest('/health/ready'),
      notInitializedResponse.response,
    );
    expect(notInitializedResponse.state.statusCode).toBe(503);
    expect(JSON.parse(notInitializedResponse.state.body).title).toBe(
      'Consumer not ready',
    );

    const notAttested = createConsumerHealthRequestHandler(
      options({
        database: databaseWith(query),
        isInitialized: () => true,
        isPolicyAttested: () => false,
      }),
    );
    const notAttestedResponse = fakeResponse();
    await notAttested(fakeRequest('/health/ready'), notAttestedResponse.response);
    expect(notAttestedResponse.state.statusCode).toBe(503);
    expect(JSON.parse(notAttestedResponse.state.body).title).toBe(
      'Policy attestation unresolved',
    );

    const ready = createConsumerHealthRequestHandler(
      options({
        database: databaseWith(query),
        isInitialized: () => true,
        isPolicyAttested: () => true,
      }),
    );
    const readyResponse = fakeResponse();
    await ready(fakeRequest('/health/ready'), readyResponse.response);
    expect(readyResponse.state.statusCode).toBe(200);
    expect(JSON.parse(readyResponse.state.body)).toEqual({ status: 'ok' });
  });

  it('GET /health/ready returns 503 when the consumer has not initialized', async () => {
    const query = vi.fn();
    const handler = createConsumerHealthRequestHandler(
      options({
        database: { query } as unknown as Queryable,
        isInitialized: () => false,
      }),
    );
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/health/ready'), response);

    expect(query).not.toHaveBeenCalled();
    expect(state.statusCode).toBe(503);
    expect(state.headers['Content-Type']).toBe('application/problem+json');
    expect(JSON.parse(state.body)).toEqual({
      type: 'about:blank',
      title: 'Consumer not ready',
      status: 503,
      detail: 'Readiness probe failed: the consumer has not initialized.',
    });
  });

  it('GET /health/ready returns 503 when the database rejects SELECT 1', async () => {
    const handler = createConsumerHealthRequestHandler(
      options({
        database: databaseWith(() => Promise.reject(new Error('connection refused'))),
      }),
    );
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/health/ready'), response);

    expect(state.statusCode).toBe(503);
    expect(state.headers['Content-Type']).toBe('application/problem+json');
    expect(JSON.parse(state.body)).toEqual({
      type: 'about:blank',
      title: 'PostgreSQL unreachable',
      status: 503,
      detail: 'Readiness probe failed: the database did not answer SELECT 1 in time.',
    });
  });

  it('GET /health/ready returns 503 when the database probe exceeds the bounded timeout', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    const handler = createConsumerHealthRequestHandler(
      options({
        database: databaseWith(() => new Promise(() => undefined)),
        probeTimeoutMs: 25,
      }),
    );
    const { response, state } = fakeResponse();

    const handled = handler(fakeRequest('/health/ready'), response);
    await vi.advanceTimersByTimeAsync(25);
    await handled;

    expect(state.statusCode).toBe(503);
    expect(JSON.parse(state.body)).toMatchObject({ title: 'PostgreSQL unreachable' });
    expect(clearTimeoutSpy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('remains ready while intentional pause/backpressure is active', async () => {
    ingestPaused.set(1);
    const handler = createConsumerHealthRequestHandler(options());
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/health/ready'), response);

    expect(state.statusCode).toBe(200);
    expect(JSON.parse(state.body)).toEqual({ status: 'ok' });
  });

  it('GET /metrics returns the existing Prometheus exposition and content type', async () => {
    const handler = createConsumerHealthRequestHandler(options());
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/metrics'), response);

    expect(state.statusCode).toBe(200);
    expect(state.headers['Content-Type']).toBe(metricsRegistry.contentType);
    expect(String(state.headers['Content-Type'])).toMatch(/^text\/plain/);
    expect(state.body).toContain('# HELP audit_ingest_paused');
    expect(state.body).toContain('audit_ingest_paused');
  });

  it('returns 404 for an unknown path', async () => {
    const handler = createConsumerHealthRequestHandler(options());
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/not-a-route'), response);

    expect(state.statusCode).toBe(404);
    expect(state.body).toBe('not found');
  });

  it('returns 500 when the request handling throws synchronously', async () => {
    const handler = createConsumerHealthRequestHandler(
      options({
        database: {
          query: (): never => {
            throw new Error('synchronous failure');
          },
        } as unknown as Queryable,
      }),
    );
    const { response, state } = fakeResponse();

    await handler(fakeRequest('/health/ready'), response);

    expect(state.statusCode).toBe(500);
    expect(state.body).toBe('internal error');
  });

  it('uses a two-second probe timeout when none is configured', () => {
    expect(CONSUMER_HEALTH_PROBE_TIMEOUT_MS).toBe(2000);
  });
});

describe('createConsumerHealthServer', () => {
  it('starts on the configured host/port, serves requests, and closes idempotently', async () => {
    const server = createConsumerHealthServer(options({ port: 0 }));
    expect(server.httpServer.listening).toBe(false);

    await server.close();

    await server.start();
    expect(server.httpServer.listening).toBe(true);
    const address = server.httpServer.address() as AddressInfo;
    expect(address.address).toBe('127.0.0.1');
    expect(address.port).toBeGreaterThan(0);

    const live = await get(address.port, '/health/live');
    expect(live.status).toBe(200);
    expect(JSON.parse(live.body)).toEqual({ status: 'ok' });

    const metrics = await get(address.port, '/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.contentType).toBe(metricsRegistry.contentType);

    await server.close();
    expect(server.httpServer.listening).toBe(false);
    await server.close();
  });

  it('rejects start() when the configured port is already in use', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(0, '127.0.0.1', resolve);
    });
    const port = (blocker.address() as AddressInfo).port;
    const server = createConsumerHealthServer(options({ port }));

    await expect(server.start()).rejects.toThrow(/EADDRINUSE|address already in use/);
    await server.close();

    await new Promise<void>((resolve) => {
      blocker.close(() => resolve());
    });
  });
});
