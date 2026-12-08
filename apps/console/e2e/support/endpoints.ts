/**
 * Canonical isolated-development endpoints for Playwright prerequisites and
 * later feature specs. Values are the documented development fixtures; they
 * are not production configuration.
 */

export const CONSOLE_ORIGIN = 'http://127.0.0.1:5174';
export const CONSOLE_URL = `${CONSOLE_ORIGIN}/`;

/** Development-only auth-bypass console instance used for accessibility scans. */
export const BYPASS_CONSOLE_ORIGIN = 'http://127.0.0.1:5175';

export const API_ORIGIN = 'http://127.0.0.1:3100';
export const API_READY_URL = `${API_ORIGIN}/health/ready`;
export const API_LIVE_URL = `${API_ORIGIN}/health/live`;

export const CONSUMER_METRICS_URL = 'http://127.0.0.1:3101/metrics';

export const KEYCLOAK_ORIGIN = 'http://127.0.0.1:8180';
export const KEYCLOAK_REALM = 'audit-dev';
export const KEYCLOAK_ISSUER = `${KEYCLOAK_ORIGIN}/realms/${KEYCLOAK_REALM}`;
export const KEYCLOAK_DISCOVERY_URL = `${KEYCLOAK_ISSUER}/.well-known/openid-configuration`;
export const KEYCLOAK_AUTH_URL = `${KEYCLOAK_ISSUER}/protocol/openid-connect/auth`;
export const KEYCLOAK_LOGOUT_URL = `${KEYCLOAK_ISSUER}/protocol/openid-connect/logout`;

export const CONSOLE_CLIENT_ID = 'audit-console';
export const CONSOLE_REDIRECT_URI = `${CONSOLE_ORIGIN}/auth/callback`;
export const CONSOLE_SILENT_CHECK_URI = `${CONSOLE_ORIGIN}/silent-check-sso.html`;
export const CONSOLE_POST_LOGOUT_URI = `${CONSOLE_ORIGIN}/`;
