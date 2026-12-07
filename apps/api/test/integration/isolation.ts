const PROJECT_HOSTS = new Set(['127.0.0.1', 'localhost']);
const PROJECT_AMQP_PORT = '5672';
const PROJECT_CONTAINERS = new Set(['audit-postgres', 'audit-rabbitmq']);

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
  if (!PROJECT_HOSTS.has(url.hostname)) {
    return undefined;
  }
  if (url.port !== PROJECT_AMQP_PORT) {
    return undefined;
  }
  return raw;
}

export function assertProjectContainer(name: string): void {
  if (!PROJECT_CONTAINERS.has(name)) {
    throw new Error(`Refusing to operate on non-project container ${name}`);
  }
}
