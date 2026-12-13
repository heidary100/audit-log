import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { describe, expect, it } from 'vitest';

/**
 * Contract test suite for docs/schemas/policy-attestation.v1.schema.json.
 *
 * The fixture matrix is shared with the runtime-validator agreement test in
 * apps/api/src/broker/policy-attestation-contract.spec.ts, so the canonical
 * schema and the hand-written validators cannot drift silently.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const schemaPath = resolve(repoRoot, 'docs/schemas/policy-attestation.v1.schema.json');
const fixturesPath = resolve(here, 'fixtures', 'policy-attestation.v1.cases.json');

interface FixtureCase {
  readonly name: string;
  readonly document: unknown;
}

interface FixtureGroup {
  readonly valid: readonly FixtureCase[];
  readonly invalid: readonly FixtureCase[];
}

interface Fixtures {
  readonly challenge: FixtureGroup;
  readonly attestation: FixtureGroup;
}

const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as Record<string, unknown>;
const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8')) as Fixtures;

const ajv = new Ajv2020({ strict: true, allErrors: true });
const addFormats = addFormatsModule as unknown as (instance: Ajv2020) => Ajv2020;
addFormats(ajv);
ajv.addSchema(schema, 'policy-attestation.v1');

const validateChallenge = ajv.compile({
  $ref: 'policy-attestation.v1#/$defs/challenge',
});
const validateAttestation = ajv.compile({
  $ref: 'policy-attestation.v1#/$defs/attestation',
});

const validators = {
  challenge: validateChallenge,
  attestation: validateAttestation,
} as const;

describe('policy-attestation.v1.schema.json', () => {
  it('compiles under Ajv 2020-12 strict mode with ajv-formats', () => {
    expect(typeof validateChallenge).toBe('function');
    expect(typeof validateAttestation).toBe('function');
  });

  for (const kind of ['challenge', 'attestation'] as const) {
    it(`accepts every valid ${kind} fixture`, () => {
      const group = fixtures[kind];
      expect(group.valid.length).toBeGreaterThan(0);
      for (const fixture of group.valid) {
        expect(
          validators[kind](fixture.document),
          `${kind} fixture "${fixture.name}" must validate`,
        ).toBe(true);
      }
    });

    it(`rejects every invalid ${kind} fixture`, () => {
      const group = fixtures[kind];
      expect(group.invalid.length).toBeGreaterThan(0);
      for (const fixture of group.invalid) {
        expect(
          validators[kind](fixture.document),
          `${kind} fixture "${fixture.name}" must be rejected`,
        ).toBe(false);
      }
    });
  }

  it('contains challenge and attestation definitions only once', () => {
    const definitions = schema['$defs'] as Record<string, unknown>;
    expect(Object.keys(definitions)).toContain('challenge');
    expect(Object.keys(definitions)).toContain('attestation');
    expect(Array.isArray(definitions['challenge'])).toBe(false);
    expect(typeof definitions['challenge']).toBe('object');
  });

  it('contains a non-empty case for every required category', () => {
    const names = (kind: 'challenge' | 'attestation'): Set<string> =>
      new Set(fixtures[kind].invalid.map((fixture) => fixture.name));
    for (const category of [
      'unknown-field',
      'missing-field',
      'wrong-type',
      'invalid-enum',
    ]) {
      expect(names('challenge').has(category)).toBe(true);
      expect(names('attestation').has(category)).toBe(true);
    }
    expect(names('challenge').has('bidi-binding')).toBe(true);
  });
});
