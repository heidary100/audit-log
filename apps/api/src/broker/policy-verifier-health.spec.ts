import {
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { metricsRegistry } from '../metrics/metrics.registry.js';
import {
  createVerifierHealthRequestHandler,
  createVerifierHealthServer,
  type VerifierHealthServer,
} from './policy-verifier-health.js';

interface FakeState {
  statusCode: number;
  body: string;
  headers: Record<string, string | number>;
}

function fakeResponse(): { response: ServerResponse; state: FakeState } {
  const state: FakeState = { statusCode: 200, body: '', headers: {} };
  const response = {
    get statusCode(): number {
      return state.statusCode;
    },
    set statusCode(value: number) {
      state.statusCode = value;
    },
    setHeader(name: string, value: string | number): void {
      state.headers[name] = value;
    },
    end(body?: string): void {
      state.body = body ?? '';
    },
  } as unknown as ServerResponse;
  return { response, state };
}

function request(url: string): IncomingMessage {
  return { url } as IncomingMessage;
}

const servers: VerifierHealthServer[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

async function get(
  port: number,
  path: string,
): Promise<{ status: number; body: string; contentType: string | undefined }> {
  return new Promise((resolve, reject) => {
    const client = httpRequest(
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
    client.on('error', reject);
    client.end();
  });
}

describe('verifier health handler', () => {
  it('reports liveness, readiness and unknown routes', async () => {
    let ready = true;
    const handler = createVerifierHealthRequestHandler({
      host: '127.0.0.1',
      port: 0,
      isReady: () => ready,
    });

    const live = fakeResponse();
    await handler(request('/health/live'), live.response);
    expect(live.state.statusCode).toBe(200);
    expect(live.state.body).toBe('{"status":"ok"}');

    const readyResponse = fakeResponse();
    await handler(request('/health/ready'), readyResponse.response);
    expect(readyResponse.state.statusCode).toBe(200);

    ready = false;
    const notReady = fakeResponse();
    await handler(request('/health/ready'), notReady.response);
    expect(notReady.state.statusCode).toBe(503);
    expect(notReady.state.body).toContain('not_ready');

    const missing = fakeResponse();
    await handler(request('/other'), missing.response);
    expect(missing.state.statusCode).toBe(404);
  });

  it('serves the shared bounded metrics registry', async () => {
    const handler = createVerifierHealthRequestHandler({
      host: '127.0.0.1',
      port: 0,
      isReady: () => true,
    });
    const { response, state } = fakeResponse();
    await handler(request('/metrics'), response);
    expect(state.statusCode).toBe(200);
    expect(state.headers['Content-Type']).toBe(metricsRegistry.contentType);
    expect(state.body).toContain('audit_policy_attestation_total');
    expect(state.body).toContain('audit_policy_verifier_ready');
    expect(state.body).not.toContain('bodySha256');
  });

  it('maps readiness and metrics exceptions to a bounded 500', async () => {
    const handler = createVerifierHealthRequestHandler({
      host: '127.0.0.1',
      port: 0,
      isReady: () => {
        throw new Error('secret detail');
      },
    });
    const readiness = fakeResponse();
    await handler(request('/health/ready'), readiness.response);
    expect(readiness.state.statusCode).toBe(500);
    expect(readiness.state.body).toBe('internal error');

    const healthy = createVerifierHealthRequestHandler({
      host: '127.0.0.1',
      port: 0,
      isReady: () => true,
    });
    vi.spyOn(metricsRegistry, 'metrics').mockRejectedValueOnce(
      new Error('registry failure'),
    );
    const metrics = fakeResponse();
    await healthy(request('/metrics'), metrics.response);
    expect(metrics.state.statusCode).toBe(500);
    expect(metrics.state.body).toBe('internal error');
  });
});

describe('verifier health server', () => {
  it('serves liveness and readiness over loopback', async () => {
    const server = createVerifierHealthServer({
      host: '127.0.0.1',
      port: 0,
      isReady: () => true,
    });
    servers.push(server);
    await server.start();
    const address = server.httpServer.address() as AddressInfo;
    await expect(get(address.port, '/health/live')).resolves.toMatchObject({
      status: 200,
      body: '{"status":"ok"}',
    });
    await expect(get(address.port, '/health/ready')).resolves.toMatchObject({
      status: 200,
    });
    const metrics = await get(address.port, '/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.contentType).toBe(metricsRegistry.contentType);
    expect(metrics.body).toContain('audit_policy_verifier_ready');
    await server.close();
    await server.close();
  });

  it('rejects a bind error so startup fails closed', async () => {
    const first = createVerifierHealthServer({
      host: '127.0.0.1',
      port: 0,
      isReady: () => true,
    });
    servers.push(first);
    await first.start();
    const port = (first.httpServer.address() as AddressInfo).port;
    const second = createVerifierHealthServer({
      host: '127.0.0.1',
      port,
      isReady: () => true,
    });
    await expect(second.start()).rejects.toThrow();
    await second.close();
  });
});
