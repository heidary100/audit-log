import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { describe, expect, it } from 'vitest';

/**
 * Contract test suite for docs/schemas/event.v1.schema.json.
 *
 * (a) compiles the schema under Ajv 2020-12 strict mode with ajv-formats;
 * (b) validates the 7 embedded examples;
 * (c) runs negative fixtures that MUST FAIL validation (malformed UUID,
 *     unknown property, wrong enum, …) plus the semantic rule
 *     batch.sequence < batch.total that the schema deliberately cannot
 *     express (documented in the schema's $comment).
 *
 * Design reference: docs/reviews/phase-1.5-resolution.md §6.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const eventSchemaPath = resolve(repoRoot, 'docs/schemas/event.v1.schema.json');

const eventSchema: Record<string, unknown> = JSON.parse(
  readFileSync(eventSchemaPath, 'utf8'),
) as Record<string, unknown>;

const ajv = new Ajv2020({ strict: true, allErrors: true });
// ajv-formats is CommonJS with an ESM-syntax declaration; Node's interop makes
// the default import callable at runtime, while TypeScript 6 models the CJS
// namespace. The cast only restores the callable type.
const addFormats = addFormatsModule as unknown as (instance: Ajv2020) => Ajv2020;
addFormats(ajv);

const validateEvent = ajv.compile(eventSchema);

/** Minimal, fully valid ENTITY CREATE event to mutate for negative fixtures. */
function validEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    occurredAt: '2026-12-05T09:41:00Z',
    source: { product: 'admin-console', environment: 'production' },
    category: 'ENTITY',
    action: 'CREATE',
    outcome: 'SUCCESS',
    actor: { type: 'USER', id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d' },
    entity: { type: 'user' },
    ...overrides,
  };
}

/**
 * Semantic rules the schema cannot express and the service enforces in code
 * (mirrors the schema $comment): batch.sequence must be < batch.total.
 */
function assertSemanticRules(event: Record<string, unknown>): void {
  const batch = event['batch'];
  if (batch !== null && typeof batch === 'object') {
    const { sequence, total } = batch as { sequence?: unknown; total?: unknown };
    if (typeof sequence === 'number' && typeof total === 'number' && sequence >= total) {
      throw new Error(`batch.sequence (${sequence}) must be < batch.total (${total})`);
    }
  }
}

describe('event.v1.schema.json', () => {
  it('(a) compiles under Ajv 2020-12 strict mode with ajv-formats', () => {
    // ajv.compile already threw if strict mode rejected the schema.
    expect(typeof validateEvent).toBe('function');
    expect(validateEvent.errors).toBeNull();
  });

  it('(b) validates all embedded examples', () => {
    const examples = eventSchema['examples'];
    expect(Array.isArray(examples)).toBe(true);
    expect(examples).toHaveLength(7);
    (examples as unknown[]).forEach((example, index) => {
      expect(validateEvent(example), `embedded example #${index} must validate`).toBe(true);
    });
  });

  describe('(c) negative fixtures that MUST fail', () => {
    const negativeCases: Array<{ name: string; event: Record<string, unknown>; instancePath?: string }> = [
      {
        name: 'uppercase UUID eventId',
        event: validEvent({ eventId: '3F6E1C2A-9B2E-4A5C-8D1F-0E2A4B6C8D10' }),
        instancePath: '/eventId',
      },
      {
        name: 'urn:uuid: prefixed eventId',
        event: validEvent({ eventId: 'urn:uuid:3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10' }),
        instancePath: '/eventId',
      },
      {
        name: 'unknown top-level property',
        event: validEvent({ smuggled: true }),
        instancePath: '',
      },
      {
        name: 'unknown property nested in source',
        event: validEvent({
          source: { product: 'admin-console', environment: 'production', extra: 1 },
        }),
        instancePath: '/source',
      },
      {
        name: 'unknown property nested in actor',
        event: validEvent({
          actor: { type: 'USER', id: 'u-1', isAdmin: true },
        }),
        instancePath: '/actor',
      },
      {
        name: 'unknown category enum value',
        event: validEvent({ category: 'PAYMENT' }),
        instancePath: '/category',
      },
      {
        name: 'unknown outcome enum value (PARTIAL is batch-only)',
        event: validEvent({ outcome: 'PARTIAL' }),
        instancePath: '/outcome',
      },
      {
        name: 'ENTITY event with a LOGIN action',
        event: validEvent({ action: 'LOGIN' }),
        instancePath: '',
      },
      {
        name: 'AUTHENTICATION event with an entity object',
        event: validEvent({
          category: 'AUTHENTICATION',
          action: 'LOGIN',
          entity: { type: 'user' },
        }),
        instancePath: '/entity',
      },
      {
        name: 'SUCCESS event carrying an error object',
        event: validEvent({ error: { code: 'SHOULD_NOT_EXIST', message: 'nope' } }),
        instancePath: '/error',
      },
      {
        name: 'USER actor without an id',
        event: validEvent({ actor: { type: 'USER' } }),
        instancePath: '/actor',
      },
      {
        name: 'UNRESOLVED actor with an id',
        event: validEvent({
          category: 'AUTHENTICATION',
          action: 'LOGIN',
          outcome: 'FAILURE',
          actor: { type: 'UNRESOLVED', id: 'u-1' },
          entity: null,
        }),
        instancePath: '/actor',
      },
      {
        name: 'successful AUTHENTICATION with an UNRESOLVED actor',
        event: validEvent({
          category: 'AUTHENTICATION',
          action: 'LOGIN',
          outcome: 'SUCCESS',
          actor: { type: 'UNRESOLVED' },
          entity: null,
        }),
        instancePath: '/actor/type',
      },
      {
        name: 'AUTHENTICATION event with change snapshots',
        event: validEvent({
          category: 'AUTHENTICATION',
          action: 'LOGOUT',
          entity: null,
          change: { before: { a: 1 } },
        }),
        instancePath: '/change',
      },
      {
        name: 'batch with a null batchId',
        event: validEvent({
          batch: {
            batchId: null,
            sequence: 0,
            total: 3,
          },
        }),
        instancePath: '/batch/batchId',
      },
      {
        name: 'batch with a negative sequence',
        event: validEvent({
          batch: { batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a', sequence: -1, total: 3 },
        }),
        instancePath: '/batch/sequence',
      },
      {
        name: 'missing eventId',
        event: (() => {
          const event = validEvent();
          delete event['eventId'];
          return event;
        })(),
        instancePath: '',
      },
    ];

    it.each(negativeCases)('$name fails Ajv validation', ({ event, instancePath }) => {
      const valid = validateEvent(event);
      expect(valid).toBe(false);
      const paths = (validateEvent.errors ?? []).map(
        (error: { instancePath: string }) => error.instancePath,
      );
      if (instancePath !== undefined) {
        expect(
          paths,
          `expected a validation error at ${instancePath}, got errors at ${JSON.stringify(paths)}`,
        ).toContain(instancePath);
      }
    });

    it('batch.sequence >= batch.total fails the semantic rule (schema-valid, semantically rejected)', () => {
      const event = validEvent({
        batch: { batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a', sequence: 2, total: 2 },
      });
      // The schema cannot express sequence < total; the service enforces it.
      expect(validateEvent(event)).toBe(true);
      expect(() => assertSemanticRules(event)).toThrow(
        /batch\.sequence \(2\) must be < batch\.total \(2\)/,
      );
    });

    it('batch.sequence < batch.total passes the semantic rule', () => {
      const event = validEvent({
        batch: { batchId: '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a', sequence: 0, total: 3 },
      });
      expect(validateEvent(event)).toBe(true);
      expect(() => assertSemanticRules(event)).not.toThrow();
    });
  });
});
