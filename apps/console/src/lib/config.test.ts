import { describe, expect, it } from 'vitest';
import {
  CONSOLE_DEVELOPMENT_ORIGIN,
  ConsoleConfigurationError,
  DEFAULT_API_BASE_URL,
  DEVELOPMENT_KEYCLOAK_CLIENT_ID,
  DEVELOPMENT_KEYCLOAK_REALM,
  DEVELOPMENT_KEYCLOAK_URL,
  getApiBaseUrl,
  getKeycloakSettings,
  isAuthDisabled,
  isDevelopmentBypassAllowed,
  isLoopbackHostname,
  isProductionBuild,
  resolveApiBaseUrl,
  resolveDevelopmentBypass,
  validateProductionKeycloakSettings,
  type KeycloakSettings,
} from './config.js';

const CONSOLE_ORIGIN = CONSOLE_DEVELOPMENT_ORIGIN;

function expectRejected(value: string, origin = CONSOLE_ORIGIN): void {
  expect(() => resolveApiBaseUrl(value, origin)).toThrow(
    ConsoleConfigurationError,
  );
}

const VALID_PRODUCTION_SETTINGS: KeycloakSettings = {
  url: 'https://sso.audit.internal',
  realm: 'audit-prod',
  clientId: 'audit-console-prod',
};

describe('loopback hostname guard', () => {
  it('accepts loopback names including trailing dots, brackets and mapped IPv6', () => {
    for (const hostname of [
      'localhost',
      'LOCALHOST',
      'localhost.',
      'auth.sub.localhost',
      'auth.sub.localhost.',
      '[::1]',
      '::1',
      '[::]',
      '::',
      '127.0.0.1',
      '127.1.2.3',
      '0.0.0.0',
      '[::ffff:127.0.0.1]',
      '::ffff:127.0.0.1',
      '[::ffff:7f00:1]',
      '::ffff:7f00:1',
    ]) {
      expect(isLoopbackHostname(hostname), hostname).toBe(true);
    }
  });

  it('rejects non-loopback and ambiguous hostnames', () => {
    for (const hostname of [
      '',
      'sso.audit.internal',
      'notlocalhost',
      'localhost.example.invalid',
      '128.0.0.1',
      '10.0.0.1',
      '2001:db8::1',
      '[2001:db8::1]',
      '::ffff:10.0.0.1',
      '::ffff:1000:1',
    ]) {
      expect(isLoopbackHostname(hostname), hostname).toBe(false);
    }
  });
});

describe('API base URL', () => {
  it('defaults to an empty same-origin base', () => {
    expect(DEFAULT_API_BASE_URL).toBe('');
    expect(resolveApiBaseUrl(undefined, CONSOLE_ORIGIN)).toBe('');
    expect(resolveApiBaseUrl('', CONSOLE_ORIGIN)).toBe('');
    expect(resolveApiBaseUrl('/', CONSOLE_ORIGIN)).toBe('');
  });

  it('accepts root-relative bases and normalizes trailing slashes', () => {
    expect(resolveApiBaseUrl('/v1', CONSOLE_ORIGIN)).toBe('/v1');
    expect(resolveApiBaseUrl('/v1/', CONSOLE_ORIGIN)).toBe('/v1');
  });

  it('accepts an absolute base only when it matches the console origin', () => {
    expect(resolveApiBaseUrl('http://127.0.0.1:5174', CONSOLE_ORIGIN)).toBe(
      CONSOLE_ORIGIN,
    );
    expect(
      resolveApiBaseUrl('http://127.0.0.1:5174/api/', CONSOLE_ORIGIN),
    ).toBe('http://127.0.0.1:5174/api');
    expect(resolveApiBaseUrl('HTTPS://CONSOLE.EXAMPLE', 'https://console.example')).toBe(
      'https://console.example',
    );
  });

  it('rejects protocol-relative, credentialed, non-HTTP(S) and external bases', () => {
    expectRejected('//evil.example');
    expectRejected('ftp://127.0.0.1:5174');
    expectRejected('javascript:alert(1)');
    expectRejected('http://user:pass@127.0.0.1:5174');
    expectRejected('https://evil.example');
    expectRejected('http://127.0.0.1:5174', 'https://127.0.0.1:5174');
  });

  it('rejects backslash, percent-encoded, whitespace and query/fragment ambiguity', () => {
    expectRejected('\\evil.example');
    expectRejected('/v1%2f..%2fevil');
    expectRejected('/%2F%2Fevil.example');
    expectRejected('/v1%5C..%5Cevil');
    expectRejected('/v1 v2');
    expectRejected('/v1?x=1');
    expectRejected('/v1#fragment');
  });

  it('rejects ambiguous absolute and scheme-relative forms that resolve elsewhere', () => {
    expectRejected('http:evil.example');
    expectRejected('https:/evil.example');
    expectRejected('http:///evil.example');
    expectRejected('https:\\\\evil.example');
    expectRejected('http://127.0.0.1:5174%2f@evil.example');
  });

  it('rejects a bare relative value and an invalid console origin', () => {
    expectRejected('v1');
    expectRejected('http://127.0.0.1:5174', 'not a url');
    expect(() => resolveApiBaseUrl('not-a-url', CONSOLE_ORIGIN)).toThrow(
      ConsoleConfigurationError,
    );
  });

  it('reads VITE_API_BASE_URL and the console origin', () => {
    expect(getApiBaseUrl({ VITE_API_BASE_URL: '/v1' }, CONSOLE_ORIGIN)).toBe(
      '/v1',
    );
    expect(getApiBaseUrl({})).toBe('');
    expect(getApiBaseUrl(undefined, CONSOLE_ORIGIN)).toBe('');
  });
});

describe('production predicate', () => {
  it('uses the build target and treats PROD as a secondary assertion', () => {
    expect(isProductionBuild({})).toBe(false);
    expect(
      isProductionBuild({ VITE_BUILD_TARGET: 'development', PROD: false }),
    ).toBe(false);
    expect(
      isProductionBuild({ VITE_BUILD_TARGET: 'production', PROD: false }),
    ).toBe(true);
    expect(
      isProductionBuild({ VITE_BUILD_TARGET: 'development', PROD: true }),
    ).toBe(true);
    expect(isProductionBuild({ PROD: true })).toBe(true);
  });
});

describe('Keycloak configuration', () => {
  it('defaults to the labelled development fixtures', () => {
    expect(getKeycloakSettings({})).toEqual({
      url: DEVELOPMENT_KEYCLOAK_URL,
      realm: DEVELOPMENT_KEYCLOAK_REALM,
      clientId: DEVELOPMENT_KEYCLOAK_CLIENT_ID,
    });
    expect(
      getKeycloakSettings({
        VITE_KEYCLOAK_URL: '',
        VITE_KEYCLOAK_REALM: '',
        VITE_KEYCLOAK_CLIENT_ID: '',
      }),
    ).toEqual({
      url: DEVELOPMENT_KEYCLOAK_URL,
      realm: DEVELOPMENT_KEYCLOAK_REALM,
      clientId: DEVELOPMENT_KEYCLOAK_CLIENT_ID,
    });
  });

  it('reads explicit values', () => {
    expect(
      getKeycloakSettings({
        VITE_KEYCLOAK_URL: 'https://sso.audit.internal',
        VITE_KEYCLOAK_REALM: 'audit-prod',
        VITE_KEYCLOAK_CLIENT_ID: 'audit-console-prod',
      }),
    ).toEqual(VALID_PRODUCTION_SETTINGS);
  });

  it('accepts valid production settings', () => {
    expect(() =>
      validateProductionKeycloakSettings(VALID_PRODUCTION_SETTINGS, {
        VITE_BUILD_TARGET: 'production',
      }),
    ).not.toThrow();
    expect(
      getKeycloakSettings({
        VITE_BUILD_TARGET: 'production',
        VITE_KEYCLOAK_URL: VALID_PRODUCTION_SETTINGS.url,
        VITE_KEYCLOAK_REALM: VALID_PRODUCTION_SETTINGS.realm,
        VITE_KEYCLOAK_CLIENT_ID: VALID_PRODUCTION_SETTINGS.clientId,
      }),
    ).toEqual(VALID_PRODUCTION_SETTINGS);
  });

  it('rejects missing values in production', () => {
    for (const settings of [
      { ...VALID_PRODUCTION_SETTINGS, url: '' },
      { ...VALID_PRODUCTION_SETTINGS, realm: '' },
      { ...VALID_PRODUCTION_SETTINGS, clientId: '' },
    ]) {
      expect(() =>
        validateProductionKeycloakSettings(settings, {
          VITE_BUILD_TARGET: 'production',
        }),
      ).toThrow(ConsoleConfigurationError);
    }
  });

  it('rejects the development realm and client in production', () => {
    expect(() =>
      validateProductionKeycloakSettings(
        { ...VALID_PRODUCTION_SETTINGS, realm: DEVELOPMENT_KEYCLOAK_REALM },
        { VITE_BUILD_TARGET: 'production' },
      ),
    ).toThrow(ConsoleConfigurationError);
    expect(() =>
      validateProductionKeycloakSettings(
        { ...VALID_PRODUCTION_SETTINGS, clientId: DEVELOPMENT_KEYCLOAK_CLIENT_ID },
        { VITE_BUILD_TARGET: 'production' },
      ),
    ).toThrow(ConsoleConfigurationError);
  });

  it('rejects placeholder values in production', () => {
    for (const settings of [
      { ...VALID_PRODUCTION_SETTINGS, url: 'https://sso.example.invalid' },
      { ...VALID_PRODUCTION_SETTINGS, realm: 'change_me' },
      { ...VALID_PRODUCTION_SETTINGS, clientId: 'your-client' },
    ]) {
      expect(() =>
        validateProductionKeycloakSettings(settings, {
          VITE_BUILD_TARGET: 'production',
        }),
      ).toThrow(ConsoleConfigurationError);
    }
  });

  it('rejects invalid, non-HTTPS, credentialed and loopback URLs in production', () => {
    for (const url of [
      'not-a-url',
      'http://sso.audit.internal',
      'https://user:pass@sso.audit.internal',
      'https://localhost:8443',
      'https://localhost.:8443',
      'https://127.0.0.1:8443',
      'https://127.1.2.3:8443',
      'https://[::1]:8443',
      'https://0.0.0.0:8443',
      'https://auth.sub.localhost',
      'https://auth.sub.localhost.:8443',
      'https://[::ffff:127.0.0.1]:8443',
      'https://[::ffff:7f00:1]:8443',
    ]) {
      expect(() =>
        validateProductionKeycloakSettings(
          { ...VALID_PRODUCTION_SETTINGS, url },
          { VITE_BUILD_TARGET: 'production' },
        ),
      ).toThrow(ConsoleConfigurationError);
    }
  });

  it('rejects the development bypass in production', () => {
    expect(() =>
      validateProductionKeycloakSettings(VALID_PRODUCTION_SETTINGS, {
        VITE_BUILD_TARGET: 'production',
        VITE_AUTH_DISABLED: 'true',
      }),
    ).toThrow(ConsoleConfigurationError);
  });

  it('fails closed when production settings are requested through the getter', () => {
    expect(() =>
      getKeycloakSettings({
        VITE_BUILD_TARGET: 'production',
        VITE_KEYCLOAK_REALM: DEVELOPMENT_KEYCLOAK_REALM,
      }),
    ).toThrow(ConsoleConfigurationError);
  });
});

describe('development bypass predicate', () => {
  it('requires a development build, DEV and the exact flag', () => {
    expect(
      isAuthDisabled({ DEV: true, VITE_AUTH_DISABLED: 'true' }),
    ).toBe(true);
    expect(
      isAuthDisabled({ DEV: false, VITE_AUTH_DISABLED: 'true' }),
    ).toBe(false);
    expect(isAuthDisabled({ DEV: true, VITE_AUTH_DISABLED: '1' })).toBe(false);
  });

  it('is disabled in every effective production build', () => {
    expect(
      isAuthDisabled({
        DEV: true,
        PROD: false,
        VITE_AUTH_DISABLED: 'true',
        VITE_BUILD_TARGET: 'production',
      }),
    ).toBe(false);
    expect(
      isAuthDisabled({
        DEV: true,
        PROD: true,
        VITE_AUTH_DISABLED: 'true',
      }),
    ).toBe(false);
  });

  it('defaults to off', () => {
    expect(isAuthDisabled()).toBe(false);
  });
});

describe('development bypass resolution (D-M4-18)', () => {
  it('requires a non-production development build before the flag is read', () => {
    expect(isDevelopmentBypassAllowed({ DEV: true })).toBe(true);
    expect(isDevelopmentBypassAllowed({ DEV: false })).toBe(false);
    expect(
      isDevelopmentBypassAllowed({
        DEV: true,
        VITE_BUILD_TARGET: 'production',
      }),
    ).toBe(false);
    expect(isDevelopmentBypassAllowed({ DEV: true, PROD: true })).toBe(false);
  });

  it('never lets the forced test prop select a bypass in production', () => {
    // `NODE_ENV=development vite build` can expose DEV=true in a production
    // artifact; the build target must still win.
    for (const env of [
      { DEV: true, VITE_BUILD_TARGET: 'production' },
      { DEV: true, PROD: true },
      { DEV: true, VITE_BUILD_TARGET: 'production', PROD: false },
    ]) {
      expect(resolveDevelopmentBypass(true, env)).toBe(false);
      expect(
        resolveDevelopmentBypass(false, {
          ...env,
          VITE_AUTH_DISABLED: 'true',
        }),
      ).toBe(false);
    }
  });

  it('honours the forced prop only in an eligible development build', () => {
    expect(resolveDevelopmentBypass(true, { DEV: true })).toBe(true);
    expect(resolveDevelopmentBypass(false, { DEV: true })).toBe(false);
    expect(
      resolveDevelopmentBypass(false, { DEV: true, VITE_AUTH_DISABLED: 'true' }),
    ).toBe(true);
    expect(
      resolveDevelopmentBypass(true, { DEV: false, VITE_AUTH_DISABLED: 'true' }),
    ).toBe(false);
  });

  it('requires the exact enabled value with the forced prop absent', () => {
    expect(isAuthDisabled({ DEV: true, VITE_AUTH_DISABLED: 'TRUE' })).toBe(
      false,
    );
    expect(isAuthDisabled({ DEV: true, VITE_AUTH_DISABLED: 'yes' })).toBe(
      false,
    );
    expect(isAuthDisabled({ DEV: true, VITE_AUTH_DISABLED: 'true ' })).toBe(
      false,
    );
  });
});
