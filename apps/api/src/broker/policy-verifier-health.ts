import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { metricsRegistry } from '../metrics/metrics.registry.js';

/**
 * Verifier liveness/readiness listener. It binds loopback only and exposes no
 * metrics or policy data: `/health/live` proves the process is up and
 * `/health/ready` reports whether the verifier loop started and holds the lock.
 */

export interface VerifierHealthServerOptions {
  readonly host: '127.0.0.1';
  readonly port: number;
  readonly isReady: () => boolean;
}

export interface VerifierHealthServer {
  readonly httpServer: Server;
  start(): Promise<void>;
  close(): Promise<void>;
}

function send(response: ServerResponse, status: number, body: string): void {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.end(body);
}

export function createVerifierHealthRequestHandler(
  options: VerifierHealthServerOptions,
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  return async (request, response) => {
    try {
      if (request.url === '/health/live') {
        send(response, 200, JSON.stringify({ status: 'ok' }));
        return;
      }
      if (request.url === '/health/ready') {
        if (options.isReady()) {
          send(response, 200, JSON.stringify({ status: 'ok' }));
        } else {
          send(
            response,
            503,
            JSON.stringify({
              status: 'not_ready',
              detail: 'the verifier loop is not active',
            }),
          );
        }
        return;
      }
      if (request.url === '/metrics') {
        const body = await metricsRegistry.metrics();
        response.statusCode = 200;
        response.setHeader('Content-Type', metricsRegistry.contentType);
        response.end(body);
        return;
      }
      response.statusCode = 404;
      response.end('not found');
    } catch {
      response.statusCode = 500;
      response.end('internal error');
    }
  };
}

export function createVerifierHealthServer(
  options: VerifierHealthServerOptions,
): VerifierHealthServer {
  const handler = createVerifierHealthRequestHandler(options);
  const httpServer = createServer((request, response) => {
    void handler(request, response);
  });
  return {
    httpServer,
    async start(): Promise<void> {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          httpServer.off('listening', onListening);
          reject(error);
        };
        const onListening = (): void => {
          httpServer.off('error', onError);
          resolve();
        };
        httpServer.once('error', onError);
        httpServer.once('listening', onListening);
        httpServer.listen(options.port, options.host);
      });
    },
    async close(): Promise<void> {
      if (!httpServer.listening) {
        return;
      }
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
}
