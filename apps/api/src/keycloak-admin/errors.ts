/**
 * Sanitized failure type for the D2 one-shot Keycloak Admin REST
 * configuration path. Messages never contain credentials, tokens or raw
 * response bodies; callers may print them to stderr.
 */
export class KeycloakConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeycloakConfigError';
  }
}
