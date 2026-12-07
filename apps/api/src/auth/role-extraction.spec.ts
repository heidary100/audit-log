import { describe, expect, it } from 'vitest';
import { extractRoles, hasRole } from './role-extraction.js';

describe('extractRoles', () => {
  it('reads realm roles from realm_access.roles', () => {
    expect(
      extractRoles({ realm_access: { roles: ['audit.read', 'other'] } }, 'realm', 'audit-service'),
    ).toEqual(['audit.read', 'other']);
  });

  it('reads client roles from resource_access.<client>.roles', () => {
    expect(
      extractRoles(
        {
          resource_access: {
            'audit-service': { roles: ['audit.read'] },
            other: { roles: ['ignored'] },
          },
        },
        'client',
        'audit-service',
      ),
    ).toEqual(['audit.read']);
  });

  it.each([
    ['missing realm_access', {}],
    ['malformed realm_access', { realm_access: [] }],
    ['non-array realm roles', { realm_access: { roles: 'audit.read' } }],
    ['missing client', { resource_access: { other: { roles: ['audit.read'] } } }],
    ['missing resource_access', {}],
    ['malformed resource_access', { resource_access: 'no' }],
    ['malformed client entry', { resource_access: { 'audit-service': 'no' } }],
    ['non-array client roles', { resource_access: { 'audit-service': { roles: {} } } }],
  ])('treats %s as no role', (_label, payload) => {
    expect(extractRoles(payload, 'realm', 'audit-service')).toEqual([]);
    expect(extractRoles(payload, 'client', 'audit-service')).toEqual([]);
  });

  it('ignores non-string role entries', () => {
    expect(
      extractRoles({ realm_access: { roles: ['audit.read', 42, null, {}, 'other'] } }, 'realm', 'x'),
    ).toEqual(['audit.read', 'other']);
  });
});

describe('hasRole', () => {
  it('checks the configured role, including the development placeholder', () => {
    expect(hasRole(['audit.read'], 'audit.read')).toBe(true);
    expect(hasRole(['other'], 'audit.read')).toBe(false);
    expect(hasRole([], 'audit.read')).toBe(false);
  });
});
