/**
 * Validated application environment. ConfigModule runs this against the
 * merged process environment + root .env file at bootstrap; a failing
 * variable prevents startup (fail fast, no silent defaults in production).
 *
 * The full variable set grows in later milestones (RabbitMQ queue names,
 * ingestion hardening, Keycloak); the M1 foundation validates exactly what
 * the running application needs.
 */
export const NODE_ENVS = ['development', 'test', 'production'] as const;

export type NodeEnv = (typeof NODE_ENVS)[number];

export interface AppEnv {
  PORT: number;
  NODE_ENV: NodeEnv;
  DATABASE_URL: string;
  AMQP_URL: string;
}

function requireString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Invalid environment: ${key} must be a non-empty string`);
  }
  return value;
}

function isNodeEnv(value: string): value is NodeEnv {
  return (NODE_ENVS as readonly string[]).includes(value);
}

export function validateEnv(config: Record<string, unknown>): AppEnv {
  const portRaw = config['PORT'];
  const port = portRaw === undefined || portRaw === '' ? 3100 : Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid environment: PORT must be an integer between 1 and 65535 (got ${String(portRaw)})`,
    );
  }

  const nodeEnvRaw = config['NODE_ENV'];
  let nodeEnv: NodeEnv;
  if (nodeEnvRaw === undefined || nodeEnvRaw === '') {
    nodeEnv = 'development';
  } else if (typeof nodeEnvRaw === 'string' && isNodeEnv(nodeEnvRaw)) {
    nodeEnv = nodeEnvRaw;
  } else {
    throw new Error(
      `Invalid environment: NODE_ENV must be one of ${NODE_ENVS.join(', ')} (got ${String(nodeEnvRaw)})`,
    );
  }

  return {
    PORT: port,
    NODE_ENV: nodeEnv,
    DATABASE_URL: requireString(config, 'DATABASE_URL'),
    AMQP_URL: requireString(config, 'AMQP_URL'),
  };
}
