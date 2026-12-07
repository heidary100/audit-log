import { describe, expect, it } from 'vitest';
import { assertProjectContainer, projectAmqpUrl } from './integration/isolation.js';

describe('integration isolation guard', () => {
  it('accepts only the project loopback AMQP endpoint', () => {
    expect(projectAmqpUrl('amqp://audit-consumer-dev:p@127.0.0.1:5672')).toBeDefined();
    expect(projectAmqpUrl('amqp://audit-consumer-dev:p@localhost:5672')).toBeDefined();
    expect(projectAmqpUrl(undefined)).toBeUndefined();
    expect(projectAmqpUrl('')).toBeUndefined();
    expect(projectAmqpUrl('not a url')).toBeUndefined();
    expect(projectAmqpUrl('amqps://audit:p@127.0.0.1:5671')).toBeUndefined();
    expect(projectAmqpUrl('amqp://audit:p@192.0.2.10:5672')).toBeUndefined();
    expect(projectAmqpUrl('amqp://audit:p@127.0.0.1:5673')).toBeUndefined();
  });

  it('refuses non-project containers including other-*', () => {
    expect(() => assertProjectContainer('audit-postgres')).not.toThrow();
    expect(() => assertProjectContainer('audit-rabbitmq')).not.toThrow();
    expect(() => assertProjectContainer('other-postgres')).toThrow(/non-project container/);
    expect(() => assertProjectContainer('other-rabbitmq')).toThrow(/non-project container/);
  });
});
