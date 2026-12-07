import { describe, expect, it } from 'vitest';
import { parseBrokerAccountUrl } from './credentials.js';

describe('parseBrokerAccountUrl', () => {
  it('parses amqp and amqps credentials with decoding', () => {
    expect(
      parseBrokerAccountUrl('amqp://audit-producer-dev:p%40ss@127.0.0.1:5672', 'audit-producer-dev'),
    ).toEqual({ username: 'audit-producer-dev', password: 'p@ss' });
    expect(
      parseBrokerAccountUrl('amqps://audit-bootstrap:secret@rabbit', 'audit-bootstrap'),
    ).toEqual({ username: 'audit-bootstrap', password: 'secret' });
  });

  it.each([
    ['a malformed URL', 'not a url', /must be valid/],
    ['a non-AMQP protocol', 'http://audit-bootstrap:p@host', /amqp: or amqps:/],
    ['a different username', 'amqp://other:p@host', /exactly audit-bootstrap/],
    ['a missing password', 'amqp://audit-bootstrap@host', /must include a password/],
  ])('rejects %s', (_label, raw, expected) => {
    expect(() => parseBrokerAccountUrl(raw, 'audit-bootstrap')).toThrow(expected);
  });
});
