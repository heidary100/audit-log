import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYCLOAK_ADMIN_BASE_URL,
  KEYCLOAK_ADMIN_BASE_URLS,
  loadKeycloakAdminConfig,
} from './config.js';

function env(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    KEYCLOAK_CONFIG_ADMIN_USERNAME: 'audit-config-admin',
    KEYCLOAK_CONFIG_ADMIN_PASSWORD: 'dedicated-password',
    ...overrides,
  };
}

describe('loadKeycloakAdminConfig', () => {
  it('defaults to the exact internal Compose base URL', () => {
    const config = loadKeycloakAdminConfig(env());
    expect(config).toEqual({
      baseUrl: DEFAULT_KEYCLOAK_ADMIN_BASE_URL,
      tokenUrl: 'http://keycloak:8080/realms/audit-dev/protocol/openid-connect/token',
      username: 'audit-config-admin',
      password: 'dedicated-password',
    });
    expect(KEYCLOAK_ADMIN_BASE_URLS).toEqual([
      'http://keycloak:8080',
      'http://127.0.0.1:8180',
    ]);
  });

  it('accepts the exact host fallback and treats an empty value as unset', () => {
    expect(
      loadKeycloakAdminConfig(env({ KEYCLOAK_ADMIN_BASE_URL: 'http://127.0.0.1:8180' }))
        .tokenUrl,
    ).toBe('http://127.0.0.1:8180/realms/audit-dev/protocol/openid-connect/token');
    expect(
      loadKeycloakAdminConfig(env({ KEYCLOAK_ADMIN_BASE_URL: '' })).baseUrl,
    ).toBe(DEFAULT_KEYCLOAK_ADMIN_BASE_URL);
  });

  it.each([
    ['username missing', { KEYCLOAK_CONFIG_ADMIN_USERNAME: undefined }],
    ['username empty', { KEYCLOAK_CONFIG_ADMIN_USERNAME: '' }],
    ['username whitespace', { KEYCLOAK_CONFIG_ADMIN_USERNAME: '   ' }],
    ['password missing', { KEYCLOAK_CONFIG_ADMIN_PASSWORD: undefined }],
    ['password empty', { KEYCLOAK_CONFIG_ADMIN_PASSWORD: '' }],
    ['password whitespace', { KEYCLOAK_CONFIG_ADMIN_PASSWORD: '   ' }],
  ])('fails closed with a sanitized error when %s', (_label, overrides) => {
    let message = '';
    try {
      loadKeycloakAdminConfig(env(overrides));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(
      /KEYCLOAK_CONFIG_ADMIN_USERNAME and KEYCLOAK_CONFIG_ADMIN_PASSWORD are required/,
    );
    expect(message).toMatch(/no master\/bootstrap or realm-admin fallback/);
    expect(message).not.toContain('dedicated-password');
  });

  it.each([
    'http://keycloak:8080/',
    'http://keycloak:8080/admin',
    'http://keycloak:8080?x=1',
    'http://keycloak:8080#fragment',
    'http://user:pass@keycloak:8080',
    'https://keycloak:8080',
    'http://localhost:8180',
    'http://127.0.0.1:8080',
    'http://keycloak:8180',
  ])('rejects the non-exact base URL %s', (baseUrl) => {
    expect(() => loadKeycloakAdminConfig(env({ KEYCLOAK_ADMIN_BASE_URL: baseUrl }))).toThrow(
      new RegExp(
        'KEYCLOAK_ADMIN_BASE_URL must be exactly http://keycloak:8080 or http://127.0.0.1:8180',
      ),
    );
  });
});
