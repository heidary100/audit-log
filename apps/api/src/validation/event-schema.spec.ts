import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SUPPORTED_SCHEMA_VERSIONS } from './contract.js';
import { loadEventSchema, resolveDefaultEventSchemaPath } from './event-schema.js';

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'audit-schema-'));

afterAll(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function writeSchema(name: string, contents: string): string {
  const path = join(temporaryDirectory, name);
  writeFileSync(path, contents, 'utf8');
  return path;
}

function withoutSchemaVersion(): Record<string, unknown> {
  const event = validEvent();
  delete event['schemaVersion'];
  return event;
}

function validEvent(): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    eventId: '3f6e1c2a-9b2e-4a5c-8d1f-0e2a4b6c8d10',
    occurredAt: '2026-12-05T09:41:00.000Z',
    source: { product: 'admin-console', environment: 'production' },
    category: 'AUTHENTICATION',
    action: 'LOGIN',
    outcome: 'SUCCESS',
    actor: {
      type: 'USER',
      id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      identifier: 'j.doe',
    },
    entity: null,
    change: null,
    error: null,
    batch: null,
    metadata: { authMethod: 'password' },
  };
}

describe('loadEventSchema', () => {
  it('resolves and compiles the real canonical schema without copying it', () => {
    const validator = loadEventSchema();

    expect(resolveDefaultEventSchemaPath()).toMatch(/docs\/schemas\/event\.v1\.schema\.json$/);
    expect(validator.supportedVersions).toEqual(['1.0']);
    expect(validator.supportedVersions).toEqual([...SUPPORTED_SCHEMA_VERSIONS]);
    expect(validator.validate(validEvent())).toEqual({ valid: true, detail: [] });
  });

  it('resolves a relative configured schema path from the repository root', () => {
    const validator = loadEventSchema('docs/schemas/event.v1.schema.json');
    expect(validator.validate(validEvent()).valid).toBe(true);
  });

  it('returns bounded path/keyword detail for an invalid event', () => {
    const validator = loadEventSchema();
    const event = { ...validEvent(), unexpected: true } as Record<string, unknown>;
    delete event['eventId'];

    const result = validator.validate(event);
    expect(result.valid).toBe(false);
    expect(result.detail.length).toBeGreaterThan(0);
    expect(result.detail.length).toBeLessThanOrEqual(10);
    for (const detail of result.detail) {
      expect(detail.path.startsWith('/') || detail.path === '/').toBe(true);
      expect(detail.keyword.length).toBeGreaterThan(0);
    }
  });

  it('reports the root pointer for a root-level schema violation', () => {
    const validator = loadEventSchema();
    expect(validator.validate({}).detail.some((detail) => detail.path === '/')).toBe(true);
  });

  it.each([
    ['a missing schemaVersion', withoutSchemaVersion()],
    ['a non-string schemaVersion', { ...validEvent(), schemaVersion: 1 }],
    ['an ENTITY event with LOGIN', {
      ...validEvent(),
      category: 'ENTITY',
      action: 'LOGIN',
      entity: { type: 'user', id: 'entity-1' },
      change: { before: {}, after: {} },
    }],
    ['an AUTHENTICATION event with CREATE', {
      ...validEvent(),
      category: 'AUTHENTICATION',
      action: 'CREATE',
      entity: null,
      change: null,
    }],
    ['a successful event with an error', {
      ...validEvent(),
      outcome: 'SUCCESS',
      error: { code: 'UNEXPECTED' },
    }],
    ['an UNRESOLVED actor with an id', {
      ...validEvent(),
      actor: { type: 'UNRESOLVED', id: 'not-allowed' },
    }],
    ['a successful authentication with an UNRESOLVED actor', {
      ...validEvent(),
      category: 'AUTHENTICATION',
      action: 'LOGIN',
      outcome: 'SUCCESS',
      actor: { type: 'UNRESOLVED' },
      entity: null,
      change: null,
    }],
    ['an overlong error message counted as code points', {
      ...validEvent(),
      outcome: 'FAILURE',
      error: { code: 'FAILED', message: '😀'.repeat(1001) },
    }],
    ['an unknown property at a schema-constrained level', {
      ...validEvent(),
      source: { product: 'admin-console', environment: 'production', extra: true },
    }],
  ])('rejects %s', (_label, event) => {
    expect(loadEventSchema().validate(event).valid).toBe(false);
  });

  it('accepts free-form metadata and change snapshot keys', () => {
    const event = {
      ...validEvent(),
      category: 'ENTITY',
      action: 'UPDATE',
      entity: { type: 'user', id: 'entity-1' },
      metadata: { 'any key': { nested: [1, 'two', null] }, 'x.y': true },
      change: {
        before: { 'free key': 1 },
        after: { nested: { password: 'secret' } },
        attempted: { 'p@ss word': 'value' },
      },
    };

    expect(loadEventSchema().validate(event)).toEqual({ valid: true, detail: [] });
  });

  it('bounds the number of reported errors', () => {
    const validator = loadEventSchema();
    const event = validEvent();
    for (let index = 0; index < 20; index += 1) {
      event[`unexpected${index}`] = index;
    }
    expect(validator.validate(event).detail).toHaveLength(10);
  });

  it('bounds the path length', () => {
    const longKey = 'k'.repeat(300);
    const path = writeSchema(
      'long-path.json',
      JSON.stringify({
        $defs: { schemaVersion: { enum: ['1.0'] } },
        type: 'object',
        properties: {
          a: {
            type: 'object',
            properties: { [longKey]: { type: 'string' } },
          },
        },
      }),
    );
    const validator = loadEventSchema(path);
    const result = validator.validate({ a: { [longKey]: 1 } });
    expect(result.valid).toBe(false);
    expect(result.detail[0]?.path.length).toBeLessThanOrEqual(256);
  });

  it('fails clearly when the schema file is missing', () => {
    expect(() => loadEventSchema(join(temporaryDirectory, 'missing.json'))).toThrow(
      /Canonical event schema is missing or unreadable/,
    );
  });

  it('fails clearly when the schema file is invalid JSON', () => {
    const path = writeSchema('invalid-json.json', '{');
    expect(() => loadEventSchema(path)).toThrow(/Canonical event schema is not valid JSON/);
  });

  it.each([
    ['a non-object root', '[]', /no \$defs\/schemaVersion enum/],
    ['a non-object $defs', '{"$defs":1}', /no \$defs\/schemaVersion enum/],
    ['a non-object schemaVersion definition', '{"$defs":{"schemaVersion":1}}', /no \$defs\/schemaVersion enum/],
    ['a missing enum', '{"$defs":{"schemaVersion":{}}}', /no supported schemaVersion values/],
    ['a non-array enum', '{"$defs":{"schemaVersion":{"enum":"1.0"}}}', /no supported schemaVersion values/],
    ['an empty enum', '{"$defs":{"schemaVersion":{"enum":[]}}}', /no supported schemaVersion values/],
    ['a non-string enum entry', '{"$defs":{"schemaVersion":{"enum":["1.0",1]}}}', /must contain only strings/],
  ])('fails clearly for %s', (_label, contents, expected) => {
    const path = writeSchema('bad-version.json', contents);
    expect(() => loadEventSchema(path)).toThrow(expected);
  });

  it('fails clearly when Ajv cannot compile the schema', () => {
    const path = writeSchema(
      'bad-schema.json',
      JSON.stringify({
        $defs: { schemaVersion: { enum: ['1.0'] } },
        type: 'bogus',
      }),
    );
    expect(() => loadEventSchema(path)).toThrow(/Canonical event schema does not compile/);
  });

});
