import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveFromRepositoryRoot } from '../config/paths.js';
import {
  Ajv2020,
  type AnySchema,
  type ErrorObject,
  type ValidateFunction,
} from 'ajv/dist/2020.js';
import type { ValidationDetail } from './errors.js';

// ajv-formats is CommonJS with only a default export; createRequire keeps the
// callable type under NodeNext resolution instead of a module namespace.
const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as (ajv: Ajv2020) => Ajv2020;

const MAX_DETAIL_ENTRIES = 10;
const MAX_DETAIL_PATH_LENGTH = 256;

export interface SchemaValidationResult {
  readonly valid: boolean;
  readonly detail: ValidationDetail[];
}

export interface EventSchemaValidator {
  /** Minor versions the compiled canonical schema declares as supported. */
  readonly supportedVersions: readonly string[];
  validate(value: unknown): SchemaValidationResult;
}

/**
 * Resolve a configured schema path. Relative paths are anchored at the
 * repository root (independent of the process CWD); absolute paths are used
 * unchanged. The module-relative depth works for dist/src and dist-test/src.
 */
export function resolveEventSchemaPath(schemaPath: string): string {
  return resolveFromRepositoryRoot(dirname(fileURLToPath(import.meta.url)), schemaPath);
}

/** Default canonical schema path (repository `docs/schemas`). */
export function resolveDefaultEventSchemaPath(): string {
  return resolveEventSchemaPath('docs/schemas/event.v1.schema.json');
}

function readSchemaFile(schemaPath: string): string {
  try {
    return readFileSync(schemaPath, 'utf8');
  } catch {
    throw new Error(`Canonical event schema is missing or unreadable: ${schemaPath}`);
  }
}

function parseSchemaJson(source: string, schemaPath: string): unknown {
  try {
    return JSON.parse(source) as unknown;
  } catch {
    throw new Error(`Canonical event schema is not valid JSON: ${schemaPath}`);
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function readSupportedVersions(schema: unknown, schemaPath: string): string[] {
  const root = asRecord(schema);
  const definitions = root === undefined ? undefined : asRecord(root['$defs']);
  const versionDefinition = definitions === undefined ? undefined : asRecord(definitions['schemaVersion']);
  if (versionDefinition === undefined) {
    throw new Error(`Canonical event schema has no $defs/schemaVersion enum: ${schemaPath}`);
  }

  const enumValues = versionDefinition['enum'];
  if (!Array.isArray(enumValues) || enumValues.length === 0) {
    throw new Error(`Canonical event schema has no supported schemaVersion values: ${schemaPath}`);
  }
  if (!enumValues.every((value): value is string => typeof value === 'string')) {
    throw new Error(`Canonical event schema schemaVersion enum must contain only strings: ${schemaPath}`);
  }

  return enumValues;
}

function normalizePath(instancePath: string): string {
  return instancePath === '' ? '/' : instancePath.slice(0, MAX_DETAIL_PATH_LENGTH);
}

function boundDetail(errors: ErrorObject[]): ValidationDetail[] {
  return errors.slice(0, MAX_DETAIL_ENTRIES).map((error) => ({
    path: normalizePath(error.instancePath),
    keyword: error.keyword.slice(0, MAX_DETAIL_PATH_LENGTH),
  }));
}

function compileSchema(schema: unknown, schemaPath: string): ValidateFunction {
  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    allowUnionTypes: true,
    validateFormats: true,
  });
  addFormats(ajv);

  try {
    return ajv.compile(schema as AnySchema);
  } catch (error) {
    throw new Error(`Canonical event schema does not compile: ${schemaPath}: ${String(error)}`);
  }
}

/**
 * Load and compile the canonical event schema at startup. A missing file,
 * invalid JSON, absent supported-version list or Ajv compile failure is a
 * startup error so the consumer cannot run with a degraded contract.
 */
export function loadEventSchema(
  schemaPath: string = resolveDefaultEventSchemaPath(),
): EventSchemaValidator {
  const resolvedPath = resolveEventSchemaPath(schemaPath);
  const schema = parseSchemaJson(readSchemaFile(resolvedPath), resolvedPath);
  const supportedVersions = readSupportedVersions(schema, resolvedPath);
  const validate = compileSchema(schema, resolvedPath);

  return {
    supportedVersions,
    validate(value: unknown): SchemaValidationResult {
      if (validate(value)) {
        return { valid: true, detail: [] };
      }
      // Ajv populates `errors` whenever validation returns false.
      return { valid: false, detail: boundDetail(validate.errors as ErrorObject[]) };
    },
  };
}
