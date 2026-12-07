export const DEFAULT_API_BASE_URL = 'http://127.0.0.1:3100';

export interface KeycloakSettings {
  url: string;
  realm: string;
  clientId: string;
}

function orDefault(value: string | undefined, fallback: string): string {
  return value !== undefined && value.length > 0 ? value : fallback;
}

/** Base URL of the read-only audit REST API (no trailing slash). */
export function getApiBaseUrl(): string {
  return orDefault(import.meta.env.VITE_API_BASE_URL, DEFAULT_API_BASE_URL).replace(/\/+$/, '');
}

/**
 * Development-only authentication bypass. When enabled the console skips
 * Keycloak entirely and acts as a synthetic development user. It is clearly
 * labelled in the UI and must never be enabled outside local development.
 */
export function isAuthDisabled(): boolean {
  return import.meta.env.VITE_AUTH_DISABLED === 'true';
}

/**
 * Keycloak settings read from Vite environment variables. The defaults are
 * safe RFC 2606 / example placeholders — real values come from operations
 * (decision O7) and are never committed.
 */
export function getKeycloakSettings(): KeycloakSettings {
  return {
    url: orDefault(import.meta.env.VITE_KEYCLOAK_URL, 'http://localhost:8080'),
    realm: orDefault(import.meta.env.VITE_KEYCLOAK_REALM, 'example-invalid'),
    clientId: orDefault(import.meta.env.VITE_KEYCLOAK_CLIENT_ID, 'example-invalid'),
  };
}
