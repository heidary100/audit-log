import { describe, expect, it } from 'vitest';
import {
  ALLOWED_DEV_SERVER_HOSTS,
  DEFAULT_API_PROXY_TARGET,
  DEFAULT_DEV_SERVER_HOST,
  DevServerConfigurationError,
  mergeDevelopmentEnvironment,
  resolveApiProxyTarget,
  resolveDevServerHost,
} from './dev-server-config.js';

describe('resolveDevServerHost', () => {
  it('defaults to loopback when unset or empty', () => {
    expect(resolveDevServerHost({})).toBe(DEFAULT_DEV_SERVER_HOST);
    expect(resolveDevServerHost({ DEV_SERVER_HOST: '' })).toBe('127.0.0.1');
    expect(DEFAULT_DEV_SERVER_HOST).toBe('127.0.0.1');
  });

  it('accepts exactly the host-fallback and container bind hosts', () => {
    expect(ALLOWED_DEV_SERVER_HOSTS).toEqual(['127.0.0.1', '0.0.0.0']);
    expect(resolveDevServerHost({ DEV_SERVER_HOST: '127.0.0.1' })).toBe(
      '127.0.0.1',
    );
    expect(resolveDevServerHost({ DEV_SERVER_HOST: '0.0.0.0' })).toBe(
      '0.0.0.0',
    );
  });

  it('rejects any other host without echoing the value', () => {
    for (const value of ['localhost', '127.0.0.2', '0.0.0.0:5174', '::']) {
      let caught: unknown;
      try {
        resolveDevServerHost({ DEV_SERVER_HOST: value });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(DevServerConfigurationError);
      expect((caught as Error).message).toContain('DEV_SERVER_HOST');
      expect((caught as Error).message).not.toContain(value);
    }
  });

  it('rejects whitespace-padded hosts', () => {
    expect(() =>
      resolveDevServerHost({ DEV_SERVER_HOST: ' 0.0.0.0' }),
    ).toThrow(DevServerConfigurationError);
  });
});

describe('resolveApiProxyTarget', () => {
  it('defaults to the host loopback API when unset or empty', () => {
    expect(resolveApiProxyTarget({})).toBe(DEFAULT_API_PROXY_TARGET);
    expect(resolveApiProxyTarget({ DEV_API_PROXY_TARGET: '' })).toBe(
      'http://127.0.0.1:3100',
    );
    expect(DEFAULT_API_PROXY_TARGET).toBe('http://127.0.0.1:3100');
  });

  it('accepts the host and Compose targets and normalizes the origin', () => {
    expect(
      resolveApiProxyTarget({
        DEV_API_PROXY_TARGET: 'http://127.0.0.1:3100',
      }),
    ).toBe('http://127.0.0.1:3100');
    expect(
      resolveApiProxyTarget({ DEV_API_PROXY_TARGET: 'http://api:3100' }),
    ).toBe('http://api:3100');
    expect(
      resolveApiProxyTarget({ DEV_API_PROXY_TARGET: 'http://api:3100/' }),
    ).toBe('http://api:3100');
    expect(
      resolveApiProxyTarget({
        DEV_API_PROXY_TARGET: 'https://api.example:8443/',
      }),
    ).toBe('https://api.example:8443');
    expect(
      resolveApiProxyTarget({ DEV_API_PROXY_TARGET: 'HTTP://API:3100' }),
    ).toBe('http://api:3100');
  });

  it('rejects malformed, non-HTTP(S) and ambiguous URLs', () => {
    for (const value of [
      'http://',
      '//api:3100',
      'ftp://api:3100',
      'ws://api:3100',
      'api:3100',
    ]) {
      expect(() =>
        resolveApiProxyTarget({ DEV_API_PROXY_TARGET: value }),
      ).toThrow(DevServerConfigurationError);
    }
  });

  it('rejects credentials, query, fragment and non-root paths', () => {
    for (const value of [
      'http://user:pass@api:3100',
      'http://:pass@api:3100',
      'http://api:3100/?x=1',
      'http://api:3100/#x',
      'http://api:3100?',
      'http://api:3100#',
      'http://api:3100/v1',
      'http://api:3100/health',
      'http://api:3100 ',
      'http://api:3100\\',
    ]) {
      expect(() =>
        resolveApiProxyTarget({ DEV_API_PROXY_TARGET: value }),
      ).toThrow(DevServerConfigurationError);
    }
  });

  it('never echoes the configured value in an error', () => {
    let caught: unknown;
    try {
      resolveApiProxyTarget({
        DEV_API_PROXY_TARGET: 'http://user:s3cret@api:3100',
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DevServerConfigurationError);
    expect((caught as Error).message).toContain('DEV_API_PROXY_TARGET');
    expect((caught as Error).message).not.toContain('s3cret');
    expect((caught as Error).message).not.toContain('user');
  });
});

describe('mergeDevelopmentEnvironment', () => {
  it('keeps file values, drops undefined and lets process env win', () => {
    const merged = mergeDevelopmentEnvironment(
      {
        DEV_SERVER_HOST: '127.0.0.1',
        DEV_API_PROXY_TARGET: 'http://127.0.0.1:3100',
        FILE_ONLY: 'from-file',
        FILE_UNDEFINED: undefined,
      },
      {
        DEV_API_PROXY_TARGET: 'http://api:3100',
        PROCESS_ONLY: 'from-process',
        PROCESS_UNDEFINED: undefined,
      },
    );

    expect(merged).toEqual({
      DEV_SERVER_HOST: '127.0.0.1',
      DEV_API_PROXY_TARGET: 'http://api:3100',
      FILE_ONLY: 'from-file',
      PROCESS_ONLY: 'from-process',
    });
  });

  it('lets a defined empty process value override a file value', () => {
    const merged = mergeDevelopmentEnvironment(
      { DEV_SERVER_HOST: '0.0.0.0' },
      { DEV_SERVER_HOST: '' },
    );
    expect(merged.DEV_SERVER_HOST).toBe('');
    expect(resolveDevServerHost(merged)).toBe('127.0.0.1');
  });

  it('handles an empty file environment', () => {
    expect(
      mergeDevelopmentEnvironment({}, { DEV_API_PROXY_TARGET: 'http://api:3100' }),
    ).toEqual({ DEV_API_PROXY_TARGET: 'http://api:3100' });
  });
});
