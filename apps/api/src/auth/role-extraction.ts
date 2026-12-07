/**
 * Configuration-driven audit-read role extraction. Missing/malformed claims
 * are treated as no role (403), never as a crash.
 */

export const ROLE_SOURCES = ['realm', 'client'] as const;

export type RoleSource = (typeof ROLE_SOURCES)[number];

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === 'string');
}

export function extractRoles(
  payload: Record<string, unknown>,
  source: RoleSource,
  clientId: string,
): string[] {
  if (source === 'realm') {
    return stringArray(asRecord(payload['realm_access'])?.['roles']);
  }
  const resourceAccess = asRecord(payload['resource_access']);
  if (resourceAccess === undefined) {
    return [];
  }
  return stringArray(asRecord(resourceAccess[clientId])?.['roles']);
}

export function hasRole(roles: readonly string[], role: string): boolean {
  return roles.includes(role);
}
