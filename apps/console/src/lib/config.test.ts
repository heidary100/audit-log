import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_API_BASE_URL,
  getApiBaseUrl,
  getKeycloakSettings,
  isAuthDisabled,
} from './config.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('config', () => {
  it('defaults the API base URL to 127.0.0.1:3100', () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    expect(getApiBaseUrl()).toBe(DEFAULT_API_BASE_URL);
  });

  it('reads and normalizes VITE_API_BASE_URL', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://audit.example.invalid/');
    expect(getApiBaseUrl()).toBe('https://audit.example.invalid');
  });

  it('treats only the literal "true" as auth-disabled', () => {
    vi.stubEnv('VITE_AUTH_DISABLED', 'true');
    expect(isAuthDisabled()).toBe(true);
    vi.stubEnv('VITE_AUTH_DISABLED', '1');
    expect(isAuthDisabled()).toBe(false);
    vi.stubEnv('VITE_AUTH_DISABLED', '');
    expect(isAuthDisabled()).toBe(false);
  });

  it('falls back to safe placeholder Keycloak settings', () => {
    vi.stubEnv('VITE_KEYCLOAK_URL', '');
    vi.stubEnv('VITE_KEYCLOAK_REALM', '');
    vi.stubEnv('VITE_KEYCLOAK_CLIENT_ID', '');
    expect(getKeycloakSettings()).toEqual({
      url: 'http://localhost:8080',
      realm: 'example-invalid',
      clientId: 'example-invalid',
    });
  });

  it('reads Keycloak settings from the environment', () => {
    vi.stubEnv('VITE_KEYCLOAK_URL', 'https://sso.example.invalid');
    vi.stubEnv('VITE_KEYCLOAK_REALM', 'dev-realm');
    vi.stubEnv('VITE_KEYCLOAK_CLIENT_ID', 'audit-console');
    expect(getKeycloakSettings()).toEqual({
      url: 'https://sso.example.invalid',
      realm: 'dev-realm',
      clientId: 'audit-console',
    });
  });
});
