import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { isValidLimit, serializeListEventsQuery } from './query.js';
import {
  ACTOR_ID_MAX_LENGTH,
  ACTOR_ID_MIN_LENGTH,
  ACTOR_TYPES,
  BATCH_INTEGRITY_CODES,
  BATCH_OVERALL_OUTCOMES,
  BATCH_STATUSES,
  CURSOR_MAX_LENGTH,
  CURSOR_MIN_LENGTH,
  DEFAULT_LIMIT,
  ENTITY_ID_MAX_LENGTH,
  ENTITY_ID_MIN_LENGTH,
  ENTITY_TYPE_MAX_LENGTH,
  ENTITY_TYPE_MIN_LENGTH,
  ENTITY_TYPE_PATTERN,
  EVENT_ACTIONS,
  EVENT_CATEGORIES,
  EVENT_ORDERINGS,
  EVENT_OUTCOMES,
  EVENT_QUERY_PARAM_NAMES,
  LIMIT_MAX,
  LIMIT_MIN,
  PRODUCER_ID_MAX_LENGTH,
  PRODUCER_ID_MIN_LENGTH,
  PRODUCER_ID_PATTERN,
  PRODUCT_MAX_LENGTH,
  PRODUCT_MIN_LENGTH,
  PRODUCT_PATTERN,
  SOURCE_ENVIRONMENTS,
  TIMESTAMP_MAX_LENGTH,
  TIMESTAMP_PATTERN,
  TRACE_REF_MAX_LENGTH,
  TRACE_REF_MIN_LENGTH,
  UUID_PATTERN,
  type AuditEvent,
  type BatchOverallOutcome,
  type BatchResult,
  type BatchStatus,
  type EventPage,
  type ListEventsParams,
  type StoredEvent,
} from './types.js';

interface SchemaObject {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  default?: unknown;
  $ref?: string;
  [key: string]: unknown;
}

interface Parameter {
  name: string;
  in: string;
  required?: boolean;
  schema: SchemaObject;
}

interface Operation {
  parameters?: Parameter[];
}

interface OpenApiDocument {
  paths: Record<string, { get?: Operation }>;
  components: {
    schemas: Record<string, SchemaObject>;
  };
}

type JsonSchemaDocument = Record<string, unknown>;

const docsRoot = resolve(process.cwd(), '../..', 'docs', 'schemas');
const openapiPath = resolve(docsRoot, 'openapi.v1.yaml');
const eventSchemaPath = resolve(docsRoot, 'event.v1.schema.json');

const openapiDocument = parse(
  readFileSync(openapiPath, 'utf8'),
) as OpenApiDocument;
const eventSchemaDocument = JSON.parse(
  readFileSync(eventSchemaPath, 'utf8'),
) as JsonSchemaDocument;

function getPointer(document: unknown, pointer: string): unknown {
  const parts = pointer
    .replace(/^\//, '')
    .split('/')
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));

  let current: unknown = document;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') {
      throw new Error(`Cannot resolve JSON pointer ${pointer}`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function resolveSchema(
  schema: SchemaObject,
  openapi: OpenApiDocument,
  eventSchema: JsonSchemaDocument,
): SchemaObject {
  if (schema.$ref === undefined) return schema;

  const [file, pointer] = schema.$ref.split('#');
  if (pointer === undefined) {
    throw new Error(`Unsupported $ref without a pointer: ${schema.$ref}`);
  }

  const document =
    file === ''
      ? openapi
      : file === './event.v1.schema.json'
        ? eventSchema
        : undefined;
  if (document === undefined) {
    throw new Error(`Unsupported $ref file: ${schema.$ref}`);
  }

  const resolved = getPointer(document, pointer);
  if (resolved === null || typeof resolved !== 'object') {
    throw new Error(`Unresolved $ref: ${schema.$ref}`);
  }
  return resolveSchema(resolved as SchemaObject, openapi, eventSchema);
}

function createReader(
  openapi: OpenApiDocument,
  eventSchema: JsonSchemaDocument,
) {
  const queryOperation = openapi.paths['/v1/events']?.get;
  if (queryOperation === undefined) {
    throw new Error('Missing GET /v1/events operation');
  }
  const queryParameters = queryOperation.parameters ?? [];
  const byName = new Map(queryParameters.map((parameter) => [parameter.name, parameter]));

  function schemaFor(name: string): SchemaObject {
    const parameter = byName.get(name);
    if (parameter === undefined) {
      throw new Error(`Missing /v1/events query parameter: ${name}`);
    }
    return resolveSchema(parameter.schema, openapi, eventSchema);
  }

  function pathParameter(path: string, name: string): Parameter {
    const operation = openapi.paths[path]?.get;
    if (operation === undefined) {
      throw new Error(`Missing GET ${path} operation`);
    }
    const parameter = operation.parameters?.find((entry) => entry.name === name);
    if (parameter === undefined) {
      throw new Error(`Missing ${path} path parameter: ${name}`);
    }
    return parameter;
  }

  function pathSchema(path: string, name: string): SchemaObject {
    return resolveSchema(pathParameter(path, name).schema, openapi, eventSchema);
  }

  return { queryParameters, byName, schemaFor, pathParameter, pathSchema };
}

function assertContract(reader: ReturnType<typeof createReader>): void {
  const names = reader.queryParameters.map((parameter) => parameter.name);

  expect(names).toHaveLength(20);
  expect(new Set(names).size).toBe(names.length);
  expect([...names].sort()).toEqual([...EVENT_QUERY_PARAM_NAMES].sort());
  expect(names).not.toContain('actorIdentifier');
  for (const parameter of reader.queryParameters) {
    expect(parameter.in).toBe('query');
  }

  const order = reader.schemaFor('order');
  expect(order.type).toBe('string');
  expect(order.enum).toEqual([...EVENT_ORDERINGS]);
  expect(order.default).toBe('occurredAt.desc');

  for (const name of ['from', 'to', 'receivedFrom', 'receivedTo']) {
    const timestamp = reader.schemaFor(name);
    expect(timestamp.type).toBe('string');
    expect(timestamp.format).toBe('date-time');
    expect(timestamp.pattern).toBe(TIMESTAMP_PATTERN);
    expect(timestamp.maxLength).toBe(TIMESTAMP_MAX_LENGTH);
  }

  expect(reader.schemaFor('category').enum).toEqual([...EVENT_CATEGORIES]);
  expect(reader.schemaFor('action').enum).toEqual([...EVENT_ACTIONS]);
  expect(reader.schemaFor('outcome').enum).toEqual([...EVENT_OUTCOMES]);

  const producerId = reader.schemaFor('producerId');
  expect(producerId.type).toBe('string');
  expect(producerId.pattern).toBe(PRODUCER_ID_PATTERN);
  expect(producerId.minLength).toBe(PRODUCER_ID_MIN_LENGTH);
  expect(producerId.maxLength).toBe(PRODUCER_ID_MAX_LENGTH);

  const sourceProduct = reader.schemaFor('sourceProduct');
  expect(sourceProduct.pattern).toBe(PRODUCT_PATTERN);
  expect(sourceProduct.minLength).toBe(PRODUCT_MIN_LENGTH);
  expect(sourceProduct.maxLength).toBe(PRODUCT_MAX_LENGTH);

  expect(reader.schemaFor('sourceEnvironment').enum).toEqual([
    ...SOURCE_ENVIRONMENTS,
  ]);
  expect(reader.schemaFor('actorType').enum).toEqual([...ACTOR_TYPES]);

  const actorId = reader.schemaFor('actorId');
  expect(actorId.minLength).toBe(ACTOR_ID_MIN_LENGTH);
  expect(actorId.maxLength).toBe(ACTOR_ID_MAX_LENGTH);

  const entityType = reader.schemaFor('entityType');
  expect(entityType.pattern).toBe(ENTITY_TYPE_PATTERN);
  expect(entityType.minLength).toBe(ENTITY_TYPE_MIN_LENGTH);
  expect(entityType.maxLength).toBe(ENTITY_TYPE_MAX_LENGTH);

  const entityId = reader.schemaFor('entityId');
  expect(entityId.minLength).toBe(ENTITY_ID_MIN_LENGTH);
  expect(entityId.maxLength).toBe(ENTITY_ID_MAX_LENGTH);

  expect(reader.schemaFor('batchId').pattern).toBe(UUID_PATTERN);

  for (const name of ['requestId', 'correlationId']) {
    const traceRef = reader.schemaFor(name);
    expect(traceRef.minLength).toBe(TRACE_REF_MIN_LENGTH);
    expect(traceRef.maxLength).toBe(TRACE_REF_MAX_LENGTH);
  }

  const limit = reader.schemaFor('limit');
  expect(limit.type).toBe('integer');
  expect(limit.minimum).toBe(LIMIT_MIN);
  expect(limit.maximum).toBe(LIMIT_MAX);
  expect(limit.default).toBe(DEFAULT_LIMIT);
  expect(isValidLimit(200)).toBe(true);
  expect(isValidLimit(201)).toBe(false);
  expect(isValidLimit(1)).toBe(true);
  expect(isValidLimit(0)).toBe(false);
  expect(isValidLimit(1.5)).toBe(false);

  const cursor = reader.schemaFor('cursor');
  expect(cursor.type).toBe('string');
  expect(cursor.minLength).toBe(CURSOR_MIN_LENGTH);
  expect(cursor.maxLength).toBe(CURSOR_MAX_LENGTH);

  const eventId = reader.pathParameter('/v1/events/{eventId}', 'eventId');
  expect(eventId.in).toBe('path');
  expect(eventId.required).toBe(true);
  expect(reader.pathSchema('/v1/events/{eventId}', 'eventId').pattern).toBe(
    UUID_PATTERN,
  );

  const producerPath = '/v1/producers/{producerId}/batches/{batchId}';
  const pathProducerId = reader.pathParameter(producerPath, 'producerId');
  expect(pathProducerId.in).toBe('path');
  expect(pathProducerId.required).toBe(true);
  const pathProducerSchema = reader.pathSchema(producerPath, 'producerId');
  expect(pathProducerSchema.pattern).toBe(PRODUCER_ID_PATTERN);
  expect(pathProducerSchema.minLength).toBe(PRODUCER_ID_MIN_LENGTH);
  expect(pathProducerSchema.maxLength).toBe(PRODUCER_ID_MAX_LENGTH);

  const pathBatchId = reader.pathParameter(producerPath, 'batchId');
  expect(pathBatchId.in).toBe('path');
  expect(pathBatchId.required).toBe(true);
  expect(reader.pathSchema(producerPath, 'batchId').pattern).toBe(UUID_PATTERN);

  const eventSchemaDefs = eventSchemaDocument['$defs'] as Record<
    string,
    SchemaObject
  >;
  expect(eventSchemaDefs.category?.enum).toEqual([...EVENT_CATEGORIES]);
  expect(eventSchemaDefs.action?.enum).toEqual([...EVENT_ACTIONS]);
  expect(eventSchemaDefs.outcome?.enum).toEqual([...EVENT_OUTCOMES]);
  expect(eventSchemaDefs.actorType?.enum).toEqual([...ACTOR_TYPES]);
  expect(eventSchemaDefs.environment?.enum).toEqual([...SOURCE_ENVIRONMENTS]);

  const components = openapiDocument.components.schemas;
  expect(components.BatchStatus?.enum).toEqual([...BATCH_STATUSES]);
  expect(components.BatchOverallOutcome?.enum).toEqual([
    ...BATCH_OVERALL_OUTCOMES,
  ]);
  const integrityIssue = components.BatchIntegrityIssue;
  const integrityCode = integrityIssue?.properties as
    | Record<string, SchemaObject>
    | undefined;
  expect(integrityCode?.code?.enum).toEqual([...BATCH_INTEGRITY_CODES]);
}

describe('console/OpenAPI contract parity', () => {
  const reader = createReader(openapiDocument, eventSchemaDocument);

  it('reads the canonical files and matches all 20 event query parameters', () => {
    assertContract(reader);
  });

  it('serializes only supplied, non-empty canonical parameters', () => {
    const serialized = serializeListEventsQuery({
      order: 'receivedAt.asc',
      category: 'AUTHENTICATION',
      actorId: 'user-1',
      limit: 200,
      cursor: 'opaque-cursor',
      producerId: '',
    });
    const params = new URLSearchParams(serialized);

    expect([...params.keys()].sort()).toEqual(
      ['order', 'category', 'actorId', 'limit', 'cursor'].sort(),
    );
    expect(params.get('limit')).toBe('200');
    expect(params.get('order')).toBe('receivedAt.asc');
    expect(serialized).not.toContain('actorIdentifier');

    expect(serializeListEventsQuery()).toBe('');
    expect(serializeListEventsQuery({})).toBe('');

    const rogueParams = {
      actorIdentifier: 'j.doe',
      limit: 50,
    } as unknown as ListEventsParams;
    expect(serializeListEventsQuery(rogueParams)).toBe('?limit=50');
  });

  it('accepts canonical shapes and unknown enum values', () => {
    const eventId = '7a1c4b8e-2d9f-4e6a-9c3b-5d7e8f9a0b1c';
    const batchId = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';
    const event: AuditEvent = {
      schemaVersion: '1.0',
      eventId,
      occurredAt: '2026-12-05T09:50:00.000Z',
      source: { product: 'admin-console', environment: 'production' },
      category: 'ENTITY',
      action: 'UPDATE',
      outcome: 'SUCCESS',
      actor: { type: 'USER', id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', identifier: 'j.doe' },
      entity: { type: 'user', id: 'int-7', label: 'Jane Doe' },
      change: { before: { apiKey: '[REDACTED]' }, after: { apiKey: '[REDACTED]' } },
      error: { code: 'SOME_CODE' },
      batch: { batchId, sequence: 0, total: 3 },
    };
    const stored: StoredEvent = {
      receivedAt: '2026-12-05T09:50:00.311Z',
      producerId: 'admin-console',
      redactionApplied: true,
      redactedPaths: ['/change/after/apiKey'],
      event,
    };

    expect(stored.event.entity?.label).toBe('Jane Doe');
    expect(stored.event.error?.message).toBeUndefined();
    expect(stored.event.batch?.batchId).toBe(batchId);

    const futureStatus: BatchStatus = 'FUTURE_STATUS';
    const futureOutcome: BatchOverallOutcome = 'FUTURE_OUTCOME';
    const batch: BatchResult = {
      producerId: 'admin-console',
      batchId,
      status: futureStatus,
      declaredTotal: 3,
      observedCount: 3,
      succeededCount: 2,
      failedCount: 1,
      missingCount: 0,
      overallOutcome: futureOutcome,
      integrityIssues: [],
    };
    expect(batch.status).toBe('FUTURE_STATUS');
    expect(batch.overallOutcome).toBe('FUTURE_OUTCOME');
  });

  it('fails on parameter drift', () => {
    const drifted = structuredClone(openapiDocument);
    drifted.paths['/v1/events']?.get?.parameters?.push({
      name: 'actorIdentifier',
      in: 'query',
      schema: { type: 'string' },
    });
    expect(() => assertContract(createReader(drifted, eventSchemaDocument))).toThrow();
  });

  it('fails on enum drift', () => {
    const drifted = structuredClone(eventSchemaDocument);
    const defs = drifted['$defs'] as Record<string, SchemaObject>;
    (defs.category?.enum as unknown[]).push('FUTURE_CATEGORY');
    expect(() => assertContract(createReader(openapiDocument, drifted))).toThrow();
  });

  it('fails on pattern drift', () => {
    const drifted = structuredClone(eventSchemaDocument);
    const defs = drifted['$defs'] as Record<string, SchemaObject>;
    defs.product!.pattern = '^.*$';
    expect(() => assertContract(createReader(openapiDocument, drifted))).toThrow();
  });

  it('fails on path-parameter drift', () => {
    const drifted = structuredClone(openapiDocument);
    const eventId = drifted.paths['/v1/events/{eventId}']?.get?.parameters?.find(
      (parameter) => parameter.name === 'eventId',
    );
    eventId!.required = false;
    expect(() => assertContract(createReader(drifted, eventSchemaDocument))).toThrow();
  });

  it('maps the canonical OpenAPI response examples to the console types', () => {
    const page = getPointer(
      openapiDocument,
      '/paths/~1v1~1events/get/responses/200/content/application~1json/examples/page/value',
    ) as EventPage;
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeNull();

    const stored = page.items[0] as StoredEvent;
    expect(stored.producerId).toBe('admin-console');
    expect(stored.receivedAt).toBe('2026-12-05T09:43:12.418Z');
    expect(stored.redactionApplied).toBe(true);
    expect(stored.redactedPaths).toEqual(['/actor/identifier']);
    expect(stored.event.actor?.type).toBe('UNRESOLVED');
    expect(stored.event.actor?.id).toBeNull();
    expect(stored.event.error?.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(stored.event.error?.message).toBe('Invalid username or password.');
    expect(stored.event.batch).toBeUndefined();

    const detail = getPointer(
      openapiDocument,
      '/paths/~1v1~1events~1{eventId}/get/responses/200/content/application~1json/examples/redactedEntityChange/value',
    ) as StoredEvent;
    expect(detail.event.entity?.type).toBe('integration');
    expect(detail.event.entity?.id).toBe('int-7');
    expect(detail.event.change?.after).toEqual({
      endpoint: 'https://partner.example.com/hook-v2',
      apiKey: '[REDACTED]',
    });

    const batchExamples = getPointer(
      openapiDocument,
      '/paths/~1v1~1producers~1{producerId}~1batches~1{batchId}/get/responses/200/content/application~1json/examples',
    ) as Record<string, { value: BatchResult }>;
    const batches = Object.values(batchExamples).map((example) => example.value);
    expect(batches).toHaveLength(3);
    for (const batch of batches) {
      expect(batch.producerId).toBe('admin-console');
      expect(batch.batchId).toBe('0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a');
      expect(batch.succeededCount + batch.failedCount).toBe(batch.observedCount);
      expect(batch.firstOccurredAt).toMatch(/Z$/);
    }
    expect(batches[0]?.status).toBe('IN_PROGRESS');
    expect(batches[0]?.overallOutcome).toBeNull();
    expect(batches[0]?.missingCount).toBe(148);
    expect(batches[1]?.status).toBe('COMPLETE');
    expect(batches[1]?.overallOutcome).toBe('PARTIAL');
    expect(batches[2]?.status).toBe('INTEGRITY_ERROR');
    expect(batches[2]?.integrityIssues).toHaveLength(2);
  });
});
