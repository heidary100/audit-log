import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repositoryRoot = resolve(process.cwd(), '../..');

function read(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
}

describe('M2 infrastructure configuration', () => {
  it('sets the broker-level max_message_size to exactly 1 MiB', () => {
    expect(read('infra/rabbitmq.conf')).toMatch(/^max_message_size = 1048576$/m);
  });

  it('mounts the RabbitMQ configuration read-only into the project broker', () => {
    const compose = read('infra/docker-compose.yml');
    expect(compose).toContain('./rabbitmq.conf:/etc/rabbitmq/rabbitmq.conf:ro');
  });

  it('documents the bound as broker-level with the 64 KiB–1 MiB residual', () => {
    const readme = read('infra/README.md');
    expect(readme).toMatch(/broker-level/i);
    expect(readme).toMatch(/64 KiB–1 MiB/);
    expect(readme).toMatch(/not a per-queue or per-vhost setting/i);
  });
});
