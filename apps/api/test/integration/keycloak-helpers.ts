export const KEYCLOAK_ISSUER = 'http://127.0.0.1:8180/realms/audit-dev';
export const KEYCLOAK_CLIENT_ID = 'audit-service';
export const KEYCLOAK_READER = { username: 'audit-reader', password: 'audit-reader-dev-password' };
export const KEYCLOAK_NO_ROLE = {
  username: 'audit-no-role',
  password: 'audit-no-role-dev-password',
};

export async function keycloakAvailable(): Promise<boolean> {
  try {
    const response = await fetch(
      `${KEYCLOAK_ISSUER}/.well-known/openid-configuration`,
      { signal: AbortSignal.timeout(2_000) },
    );
    return response.ok;
  } catch {
    return false;
  }
}

export async function passwordGrant(
  username: string,
  password: string,
): Promise<string | undefined> {
  const body = new URLSearchParams({
    grant_type: 'password',
    client_id: KEYCLOAK_CLIENT_ID,
    username,
    password,
  });
  try {
    const response = await fetch(
      `${KEYCLOAK_ISSUER}/protocol/openid-connect/token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(5_000),
      },
    );
    if (!response.ok) {
      return undefined;
    }
    const json = (await response.json()) as { access_token?: unknown };
    return typeof json.access_token === 'string' ? json.access_token : undefined;
  } catch {
    return undefined;
  }
}
