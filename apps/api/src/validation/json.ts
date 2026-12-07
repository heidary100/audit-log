/**
 * Prototype-safe JSON value model. Strict parsing materializes into
 * null-prototype objects; consumers must treat values as data, never as
 * property bags that can reach an object prototype.
 */

export type JsonPrimitive = null | boolean | number | string;

export type JsonValue = JsonPrimitive | JsonValue[] | JsonObject;

export interface JsonObject {
  [key: string]: JsonValue;
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Create a null-prototype object so `__proto__`/`constructor` stay data. */
export function createJsonObject(): JsonObject {
  return Object.create(null) as JsonObject;
}
