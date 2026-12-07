import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * Source-based cross-contract checks between docs/schemas/openapi.v1.yaml and
 * docs/schemas/event.v1.schema.json.
 *
 * These checks read the UNBUNDLED OpenAPI source directly, never the Redocly
 * bundle: bundling rewrites external `$ref` targets into internal
 * `#/components/schemas/…` pointers, which would make these assertions pass
 * vacuously (docs/development.md §4, docs/reviews/phase-1.5-resolution.md §6).
 *
 * YAML parsing alone is not validation; it only locates the `$ref`s so the
 * source-level rules can be asserted. Validation happens in Ajv (event-schema
 * suite) and Redocly (openapi suite).
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const openapiPath = resolve(repoRoot, 'docs/schemas/openapi.v1.yaml');
const eventSchemaPath = resolve(repoRoot, 'docs/schemas/event.v1.schema.json');

const EVENT_SCHEMA_PREFIX = './event.v1.schema.json';
const EVENT_DEFS_PREFIX = `${EVENT_SCHEMA_PREFIX}#/$defs/`;

type RefObject = { $ref?: unknown };

const openapi = parse(readFileSync(openapiPath, 'utf8')) as Record<string, unknown>;
const eventSchema = JSON.parse(readFileSync(eventSchemaPath, 'utf8')) as {
  $defs?: Record<string, unknown>;
};

function refOf(node: unknown): string | undefined {
  if (node !== null && typeof node === 'object') {
    const ref = (node as RefObject)['$ref'];
    if (typeof ref === 'string') {
      return ref;
    }
  }
  return undefined;
}

/** Every query/path parameter across all operations, with its origin. */
function collectParameters(doc: Record<string, unknown>): Array<{ origin: string; parameter: unknown }> {
  const found: Array<{ origin: string; parameter: unknown }> = [];
  const paths = doc['paths'];
  if (paths === null || typeof paths !== 'object') {
    return found;
  }
  for (const [pathKey, pathItem] of Object.entries(paths as Record<string, unknown>)) {
    if (pathItem === null || typeof pathItem !== 'object') {
      continue;
    }
    for (const [method, operation] of Object.entries(pathItem as Record<string, unknown>)) {
      if (['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'].includes(method)) {
        const parameters = (operation as { parameters?: unknown[] })['parameters'];
        if (Array.isArray(parameters)) {
          for (const parameter of parameters) {
            const location = (parameter as { in?: unknown })['in'];
            if (location === 'query' || location === 'path') {
              found.push({ origin: `${method.toUpperCase()} ${pathKey}`, parameter });
            }
          }
        }
      }
    }
  }
  return found;
}

describe('openapi.v1.yaml ↔ event.v1.schema.json (source-based)', () => {
  it('AuditEventV1 references the event schema file (no duplicated definitions)', () => {
    const components = openapi['components'] as {
      schemas?: Record<string, unknown>;
    };
    const auditEventV1 = components['schemas']?.['AuditEventV1'];
    expect(auditEventV1).toBeDefined();
    expect(refOf(auditEventV1)).toBe(EVENT_SCHEMA_PREFIX);
  });

  it('StoredEvent embeds the canonical event through AuditEventV1 (indirect reference)', () => {
    const components = openapi['components'] as {
      schemas?: Record<string, unknown>;
    };
    const storedEvent = components['schemas']?.['StoredEvent'] as {
      properties?: Record<string, unknown>;
    };
    expect(refOf(storedEvent.properties?.['event'])).toBe('#/components/schemas/AuditEventV1');
  });

  it('every query/path parameter $ref is either internal or points into the event schema $defs', () => {
    const eventDefs = eventSchema['$defs'] ?? {};
    const violations: string[] = [];
    for (const { origin, parameter } of collectParameters(openapi)) {
      const schema = (parameter as { schema?: unknown })['schema'];
      const ref = refOf(schema);
      if (ref === undefined) {
        // Inline schemas (e.g. `order`, `limit`, `cursor`) are allowed.
        continue;
      }
      if (ref.startsWith('#/')) {
        // Internal component reference (e.g. ProducerId) — fine.
        continue;
      }
      if (ref.startsWith(EVENT_DEFS_PREFIX)) {
        const defName = ref.slice(EVENT_DEFS_PREFIX.length);
        if (defName === '' || eventDefs[defName] === undefined) {
          violations.push(`${origin}: $ref ${ref} targets a non-existent $defs entry`);
        }
        continue;
      }
      violations.push(`${origin}: $ref ${ref} is neither internal nor a ${EVENT_DEFS_PREFIX}<def> pointer`);
    }
    expect(violations, violations.join('\n')).toHaveLength(0);
  });

  it('query/path parameters reference event-schema definitions for every event field filter', () => {
    const eventDefs = eventSchema['$defs'] ?? {};
    const eventSchemaRefs = collectParameters(openapi)
      .map(({ parameter }) => refOf((parameter as { schema?: unknown })['schema']))
      .filter((ref): ref is string => ref !== undefined && ref.startsWith(EVENT_DEFS_PREFIX));
    // 16 query parameters that reference event-schema $defs (from/to,
    // receivedFrom/receivedTo, category, action, outcome, sourceProduct,
    // sourceEnvironment, actorType, actorId, entityType, entityId, batchId,
    // requestId, correlationId) + 2 path parameters (eventId, batchId).
    // Inline schemas (order/limit/cursor) and the internal ProducerId ref are
    // not counted here. `actorIdentifier` is intentionally absent (T5
    // deferred). Update this number when parameters change intentionally.
    expect(eventSchemaRefs).toHaveLength(18);
    for (const ref of eventSchemaRefs) {
      const defName = ref.slice(EVENT_DEFS_PREFIX.length);
      expect(eventDefs[defName], `$defs/${defName} must exist in the event schema`).toBeDefined();
    }

    const queryNames = collectParameters(openapi)
      .filter(({ parameter }) => (parameter as { in?: unknown })['in'] === 'query')
      .map(({ parameter }) => (parameter as { name?: unknown })['name'])
      .filter((name): name is string => typeof name === 'string')
      .sort();
    expect(queryNames).not.toContain('actorIdentifier');
    expect(queryNames).toEqual(
      [
        'order',
        'from',
        'to',
        'receivedFrom',
        'receivedTo',
        'category',
        'action',
        'outcome',
        'producerId',
        'sourceProduct',
        'sourceEnvironment',
        'actorType',
        'actorId',
        'entityType',
        'entityId',
        'batchId',
        'requestId',
        'correlationId',
        'limit',
        'cursor',
      ].sort(),
    );
  });

  it('other event-schema references in the OpenAPI document follow the same $defs form', () => {
    const eventDefs = eventSchema['$defs'] ?? {};
    const raw = readFileSync(openapiPath, 'utf8');
    const refPattern = /["'](\.\/event\.v1\.schema\.json#[^"']+)["']/g;
    const violations: string[] = [];
    for (const match of raw.matchAll(refPattern)) {
      const ref = match[1] ?? '';
      if (!ref.startsWith(EVENT_DEFS_PREFIX)) {
        violations.push(`reference not rooted in $defs: ${ref}`);
        continue;
      }
      const defName = ref.slice(EVENT_DEFS_PREFIX.length);
      if (eventDefs[defName] === undefined) {
        violations.push(`reference to non-existent $defs/${defName}: ${ref}`);
      }
    }
    // The whole-file reference (AuditEventV1 -> ./event.v1.schema.json) is
    // matched by the pattern without a # fragment and is handled separately.
    expect(violations, violations.join('\n')).toHaveLength(0);
  });
});
