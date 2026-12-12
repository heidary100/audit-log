/**
 * Dedicated operator configuration for the D2 one-shot. Only the narrow
 * `KEYCLOAK_CONFIG_ADMIN_*` credentials are accepted; there is deliberately no
 * master/bootstrap or realm-admin fallback.
 */
import { KeycloakConfigError } from './errors.js';
import { REALM_NAME } from './representation.js';

export const DEFAULT_KEYCLOAK_ADMIN_BASE_URL = 'http://keycloak:8080';
export const KEYCLOAK_ADMIN_BASE_URLS = ['http://keycloak:8080', 'http://127.0.0.1:8180'] as const;

export interface KeycloakAdminConfig {
  readonly baseUrl: string;
  readonly tokenUrl: string;
  readonly username: string;
  readonly password: string;
}

const CREDENTIALS_ERROR =
  'KEYCLOAK_CONFIG_ADMIN_USERNAME and KEYCLOAK_CONFIG_ADMIN_PASSWORD are required for the Keycloak Admin REST configuration; no master/bootstrap or realm-admin fallback is available';

function requireCredentials(env: NodeJS.ProcessEnv): {
  readonly username: string;
  readonly password: string;
} {
  const username = env['KEYCLOAK_CONFIG_ADMIN_USERNAME'];
  const password = env['KEYCLOAK_CONFIG_ADMIN_PASSWORD'];
  if (
    username === undefined ||
    username.trim() === '' ||
    password === undefined ||
    password.trim() === ''
  ) {
    throw new KeycloakConfigError(CREDENTIALS_ERROR);
  }
  return { username, password };
}

export function loadKeycloakAdminConfig(env: NodeJS.ProcessEnv): KeycloakAdminConfig {
  const { username, password } = requireCredentials(env);
  const configured = env['KEYCLOAK_ADMIN_BASE_URL'];
  const baseUrl =
    configured === undefined || configured === ''
      ? DEFAULT_KEYCLOAK_ADMIN_BASE_URL
      : configured;
  if (!(KEYCLOAK_ADMIN_BASE_URLS as readonly string[]).includes(baseUrl)) {
    throw new KeycloakConfigError(
      `KEYCLOAK_ADMIN_BASE_URL must be exactly ${KEYCLOAK_ADMIN_BASE_URLS.join(' or ')}`,
    );
  }
  return {
    baseUrl,
    tokenUrl: `${baseUrl}/realms/${REALM_NAME}/protocol/openid-connect/token`,
    username,
    password,
  };
}
