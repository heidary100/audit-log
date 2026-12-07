import { describe, expect, it } from 'vitest';
import {
  CANONICAL_UUID_PATTERN,
  EVENT_ENVIRONMENTS,
  PRODUCT_PATTERN,
  SUPPORTED_SCHEMA_VERSIONS,
  isCanonicalUuid,
  isEventEnvironment,
  isProductIdentifier,
  isSupportedSchemaVersion,
} from './contract.js';

describe('event-contract constants', () => {
  it('matches the canonical contract values', () => {
    expect(EVENT_ENVIRONMENTS).toEqual(['production', 'staging', 'development']);
    expect(SUPPORTED_SCHEMA_VERSIONS).toEqual(['1.0']);
    expect(CANONICAL_UUID_PATTERN.test('3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10')).toBe(true);
    expect(PRODUCT_PATTERN.test('admin-console')).toBe(true);
  });

  it('accepts only canonical lowercase UUIDs', () => {
    expect(isCanonicalUuid('3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10')).toBe(true);
    expect(isCanonicalUuid('3F6E1C2A-9B2E-4A5C-8D1F-0E2A4B6C8D10')).toBe(false);
    expect(isCanonicalUuid('urn:uuid:3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10')).toBe(false);
    expect(isCanonicalUuid('not-a-uuid')).toBe(false);
  });

  it('accepts only supported schema versions', () => {
    expect(isSupportedSchemaVersion('1.0')).toBe(true);
    expect(isSupportedSchemaVersion('1.1')).toBe(false);
  });

  it('accepts only kebab-case product identifiers', () => {
    expect(isProductIdentifier('admin-console')).toBe(true);
    expect(isProductIdentifier('Admin-Console')).toBe(false);
    expect(isProductIdentifier('-leading')).toBe(false);
  });

  it('accepts only the contract environments', () => {
    expect(isEventEnvironment('production')).toBe(true);
    expect(isEventEnvironment('staging')).toBe(true);
    expect(isEventEnvironment('development')).toBe(true);
    expect(isEventEnvironment('qa')).toBe(false);
  });
});
