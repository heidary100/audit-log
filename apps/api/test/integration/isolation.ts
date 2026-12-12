const PROJECT_HOSTS = new Set(['127.0.0.1', 'localhost']);
const PROJECT_AMQP_PORT = '5672';
const PROJECT_CONTAINERS = new Set(['audit-postgres', 'audit-rabbitmq']);

// Explicitly gated isolated integration stack (disposable docker network).
// Only the exact service DNS name and port are accepted; the shared audit
// containers are not reachable from that network.
const ISOLATED_HOST = 'rabbitmq';
const ISOLATED_PORT = '5672';
const ISOLATED_HOST_MODE_HOST = '127.0.0.1';
const ISOLATED_HOST_MODE_PORT = '5673';
const ISOLATED_CONTAINERS = new Set(['audit-m5-it-postgres', 'audit-m5-it-rabbitmq']);

/** Only the project's loopback RabbitMQ is allowed in integration tests. */
export function projectAmqpUrl(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'amqp:') {
    return undefined;
  }
  const isolated = process.env['INTEGRATION_ISOLATED_STACK'];
  if (isolated === '1') {
    return url.hostname === ISOLATED_HOST && url.port === ISOLATED_PORT ? raw : undefined;
  }
  if (isolated === 'host') {
    return url.hostname === ISOLATED_HOST_MODE_HOST && url.port === ISOLATED_HOST_MODE_PORT
      ? raw
      : undefined;
  }
  if (!PROJECT_HOSTS.has(url.hostname)) {
    return undefined;
  }
  if (url.port !== PROJECT_AMQP_PORT) {
    return undefined;
  }
  return raw;
}

export function assertProjectContainer(name: string): void {
  const isolated = process.env['INTEGRATION_ISOLATED_STACK'] === 'host';
  if (!PROJECT_CONTAINERS.has(name) && !(isolated && ISOLATED_CONTAINERS.has(name))) {
    throw new Error(`Refusing to operate on non-project container ${name}`);
  }
}
