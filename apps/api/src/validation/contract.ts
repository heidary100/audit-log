/**
 * Canonical event-contract constants shared by the strict parser, semantic
 * checks and the producer registry. They mirror docs/event-contract.md and
 * docs/schemas/event.v1.schema.json; the schema remains the source of truth
 * for validation, so these values are deliberately small and non-duplicative.
 */

export const EVENT_ENVIRONMENTS = ['production', 'staging', 'development'] as const;

export type EventEnvironment = (typeof EVENT_ENVIRONMENTS)[number];

/** Canonical lowercase 8-4-4-4-12 UUID, exactly as the contract pattern. */
export const CANONICAL_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Lowercase kebab-case product/entity identifier from the contract. */
export const PRODUCT_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * Supported major 1 minor versions. Kept in sync with `$defs/schemaVersion`
 * in the canonical schema; the schema loader reads the enum directly and the
 * contract test asserts the two agree.
 */
export const SUPPORTED_SCHEMA_VERSIONS = ['1.0'] as const;

export type SupportedSchemaVersion = (typeof SUPPORTED_SCHEMA_VERSIONS)[number];

export function isCanonicalUuid(value: string): boolean {
  return CANONICAL_UUID_PATTERN.test(value);
}

export function isSupportedSchemaVersion(value: string): value is SupportedSchemaVersion {
  return (SUPPORTED_SCHEMA_VERSIONS as readonly string[]).includes(value);
}

export function isProductIdentifier(value: string): boolean {
  return PRODUCT_PATTERN.test(value);
}

export function isEventEnvironment(value: string): value is EventEnvironment {
  return (EVENT_ENVIRONMENTS as readonly string[]).includes(value);
}
