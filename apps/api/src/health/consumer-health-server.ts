import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { BindHost } from '../config/env.validation.js';
import { metricsRegistry } from '../metrics/metrics.registry.js';
import type { Queryable } from '../persistence/queryable.js';

/**
 * Readiness probe bound: a hung PostgreSQL socket must not hang the health
 * endpoint. Mirrors the API readiness window (docs/development.md, design §5).
 */
export const CONSUMER_HEALTH_PROBE_TIMEOUT_MS = 2000;

export interface ConsumerHealthStatusBody {
  readonly status: 'ok';
}

export interface ConsumerHealthProblemBody {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
}

export interface ConsumerHealthServerOptions {
  readonly host: BindHost;
  readonly port: number;
  readonly database: Queryable;
  readonly isInitialized: () => boolean;
  /** Phase 2: readiness additionally requires a verified startup attestation. */
  readonly isPolicyAttested?: () => boolean;
  readonly probeTimeoutMs?: number;
}

export interface ConsumerHealthServer {
  /** Exposed for tests and graceful-close diagnostics. */
  readonly httpServer: Server;
  start(): Promise<void>;
  close(): Promise<void>;
}

const NOT_INITIALIZED_BODY: ConsumerHealthProblemBody = {
  type: 'about:blank',
  title: 'Consumer not ready',
  status: 503,
  detail: 'Readiness probe failed: the consumer has not initialized.',
};

const DATABASE_NOT_READY_BODY: ConsumerHealthProblemBody = {
  type: 'about:blank',
  title: 'PostgreSQL unreachable',
  status: 503,
  detail: 'Readiness probe failed: the database did not answer SELECT 1 in time.',
};

const POLICY_NOT_ATTESTED_BODY: ConsumerHealthProblemBody = {
  type: 'about:blank',
  title: 'Policy attestation unresolved',
  status: 503,
  detail:
    'Readiness probe failed: the policy-attestation startup gate has not produced a verified success.',
};

function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: ConsumerHealthStatusBody | ConsumerHealthProblemBody,
  contentType: string,
): void {
  response.statusCode = statusCode;
  response.setHeader('Content-Type', contentType);
  response.end(JSON.stringify(body));
}

/**
 * Bounded database probe. A rejection (down/refused) and a timeout both mean
 * "not ready"; the timer is always cleared so the process has no dangling
 * handle after a request.
 */
async function isDatabaseReady(database: Queryable, timeoutMs: number): Promise<boolean> {
  const probe = database.query('SELECT 1').then(
    () => true as const,
    () => false as const,
  );

  let resolveTimeout!: (value: false) => void;
  const timeout = new Promise<false>((resolve) => {
    resolveTimeout = resolve;
  });
  const timer = setTimeout(() => resolveTimeout(false), timeoutMs);

  try {
    return await Promise.race([probe, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Consumer observability handler:
 * - GET /health/live  -> 200 `{status:"ok"}` (process only, no dependencies)
 * - GET /health/ready -> 200 only when initialized and PostgreSQL answers
 * - GET /metrics      -> the existing Prometheus exposition/content type
 * - anything else     -> 404
 *
 * Intentional pause/backpressure and RabbitMQ connectivity never gate
 * readiness: the consumer stays ready and `audit_ingest_paused` exposes the
 * pause instead of triggering a restart loop.
 */
export function createConsumerHealthRequestHandler(
  options: ConsumerHealthServerOptions,
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  const probeTimeoutMs = options.probeTimeoutMs ?? CONSUMER_HEALTH_PROBE_TIMEOUT_MS;

  return async (request, response) => {
    try {
      if (request.url === '/health/live') {
        sendJson(response, 200, { status: 'ok' }, 'application/json');
        return;
      }

      if (request.url === '/health/ready') {
        if (!options.isInitialized()) {
          sendJson(response, 503, NOT_INITIALIZED_BODY, 'application/problem+json');
          return;
        }
        if (
          options.isPolicyAttested !== undefined &&
          !options.isPolicyAttested()
        ) {
          sendJson(response, 503, POLICY_NOT_ATTESTED_BODY, 'application/problem+json');
          return;
        }
        if (!(await isDatabaseReady(options.database, probeTimeoutMs))) {
          sendJson(response, 503, DATABASE_NOT_READY_BODY, 'application/problem+json');
          return;
        }
        sendJson(response, 200, { status: 'ok' }, 'application/json');
        return;
      }

      if (request.url === '/metrics') {
        response.statusCode = 200;
        response.setHeader('Content-Type', metricsRegistry.contentType);
        response.end(await metricsRegistry.metrics());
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

/**
 * Bind the consumer health/metrics listener. `start()` rejects on bind errors
 * (for example an occupied port) so startup can fail closed; `close()` is
 * idempotent so shutdown and startup-failure paths can both call it.
 */
export function createConsumerHealthServer(
  options: ConsumerHealthServerOptions,
): ConsumerHealthServer {
  const handler = createConsumerHealthRequestHandler(options);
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
