import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.validation.js';

function fullConfig(): Record<string, unknown> {
  return {
    PORT: '3100',
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://audit:audit@127.0.0.1:5433/audit_logs',
    AMQP_URL: 'amqp://audit:audit@127.0.0.1:5672',
  };
}

function without(config: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...config };
  delete copy[key];
  return copy;
}

describe('validateEnv', () => {
  it('accepts a full valid environment and converts PORT to a number', () => {
    expect(validateEnv(fullConfig())).toEqual({
      PORT: 3100,
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://audit:audit@127.0.0.1:5433/audit_logs',
      AMQP_URL: 'amqp://audit:audit@127.0.0.1:5672',
    });
  });

  it('defaults PORT to 3100 when unset', () => {
    expect(validateEnv(without(fullConfig(), 'PORT'))['PORT']).toBe(3100);
  });

  it('defaults PORT to 3100 when empty', () => {
    expect(validateEnv({ ...fullConfig(), PORT: '' })['PORT']).toBe(3100);
  });

  it.each(['1', '65535'])('accepts PORT at the boundary %s', (port) => {
    expect(validateEnv({ ...fullConfig(), PORT: port })['PORT']).toBe(Number(port));
  });

  it.each([
    ['abc', 'abc'],
    ['a fraction 1.5', '1.5'],
    ['zero 0', '0'],
    ['negative -1', '-1'],
    ['too large 65536', '65536'],
  ])('rejects invalid PORT (%s)', (_label, port) => {
    expect(() => validateEnv({ ...fullConfig(), PORT: port })).toThrow(
      /PORT must be an integer between 1 and 65535/,
    );
  });

  it('defaults NODE_ENV to development when unset', () => {
    expect(validateEnv(without(fullConfig(), 'NODE_ENV'))['NODE_ENV']).toBe('development');
  });

  it('defaults NODE_ENV to development when empty', () => {
    expect(validateEnv({ ...fullConfig(), NODE_ENV: '' })['NODE_ENV']).toBe('development');
  });

  it.each(['development', 'test', 'production'])('accepts the allowlisted NODE_ENV %s', (nodeEnv) => {
    expect(validateEnv({ ...fullConfig(), NODE_ENV: nodeEnv })['NODE_ENV']).toBe(nodeEnv);
  });

  it.each([
    ['an unknown name', 'staging'],
    ['wrong casing', 'Production'],
    ['whitespace', ' production '],
    ['the empty-ish string " "', ' '],
  ])('rejects NODE_ENV with %s', (_label, nodeEnv) => {
    expect(() => validateEnv({ ...fullConfig(), NODE_ENV: nodeEnv })).toThrow(
      /NODE_ENV must be one of development, test, production/,
    );
  });

  it('rejects a non-string NODE_ENV', () => {
    expect(() => validateEnv({ ...fullConfig(), NODE_ENV: 42 })).toThrow(
      /NODE_ENV must be one of development, test, production \(got 42\)/,
    );
  });

  it('rejects a missing DATABASE_URL', () => {
    expect(() => validateEnv(without(fullConfig(), 'DATABASE_URL'))).toThrow(
      /DATABASE_URL must be a non-empty string/,
    );
  });

  it('rejects an empty DATABASE_URL', () => {
    expect(() => validateEnv({ ...fullConfig(), DATABASE_URL: '' })).toThrow(
      /DATABASE_URL must be a non-empty string/,
    );
  });

  it('rejects a whitespace-only DATABASE_URL', () => {
    expect(() => validateEnv({ ...fullConfig(), DATABASE_URL: '   ' })).toThrow(
      /DATABASE_URL must be a non-empty string/,
    );
  });

  it('rejects a non-string DATABASE_URL', () => {
    expect(() => validateEnv({ ...fullConfig(), DATABASE_URL: 42 })).toThrow(
      /DATABASE_URL must be a non-empty string/,
    );
  });

  it('rejects a missing AMQP_URL', () => {
    expect(() => validateEnv(without(fullConfig(), 'AMQP_URL'))).toThrow(
      /AMQP_URL must be a non-empty string/,
    );
  });

  it('rejects an empty AMQP_URL', () => {
    expect(() => validateEnv({ ...fullConfig(), AMQP_URL: '' })).toThrow(
      /AMQP_URL must be a non-empty string/,
    );
  });

  it('rejects a whitespace-only AMQP_URL', () => {
    expect(() => validateEnv({ ...fullConfig(), AMQP_URL: ' ' })).toThrow(
      /AMQP_URL must be a non-empty string/,
    );
  });

  it('rejects a non-string AMQP_URL', () => {
    expect(() => validateEnv({ ...fullConfig(), AMQP_URL: null })).toThrow(
      /AMQP_URL must be a non-empty string/,
    );
  });
});
