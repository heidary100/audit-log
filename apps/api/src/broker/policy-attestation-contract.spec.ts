import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { resolveFromRepositoryRoot } from '../config/paths.js';
import {
  validatePolicyAttestation,
  validatePolicyChallenge,
} from './policy-attestation.js';

/**
 * Agreement test: the hand-written runtime validators and the canonical
 * docs/schemas/policy-attestation.v1.schema.json must accept and reject the
 * same shared fixture matrix (unknown fields, missing fields, wrong types and
 * enum values). The fixture file is the contracts-package source of truth.
 */

const require = createRequire(import.meta.url);
const addFormats = require('ajv-formats') as (ajv: Ajv2020) => Ajv2020;

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolveFromRepositoryRoot(
  here,
  'docs/schemas/policy-attestation.v1.schema.json',
);
const fixturesPath = resolveFromRepositoryRoot(
  here,
  'packages/contracts/test/fixtures/policy-attestation.v1.cases.json',
);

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
addFormats(ajv);
ajv.addSchema(schema, 'policy-attestation.v1');

const schemaValidators = {
  challenge: ajv.compile({ $ref: 'policy-attestation.v1#/$defs/challenge' }),
  attestation: ajv.compile({ $ref: 'policy-attestation.v1#/$defs/attestation' }),
} as const;

const runtimeValidators = {
  challenge: validatePolicyChallenge,
  attestation: validatePolicyAttestation,
} as const;

function runtimeAccepts(kind: 'challenge' | 'attestation', document: unknown): boolean {
  try {
    runtimeValidators[kind](document);
    return true;
  } catch {
    return false;
  }
}

describe('policy attestation canonical schema agreement', () => {
  for (const kind of ['challenge', 'attestation'] as const) {
    it(`accepts and rejects the same valid ${kind} fixtures`, () => {
      for (const fixture of fixtures[kind].valid) {
        expect(
          schemaValidators[kind](fixture.document),
          `${kind} "${fixture.name}" must pass the canonical schema`,
        ).toBe(true);
        expect(
          runtimeAccepts(kind, fixture.document),
          `${kind} "${fixture.name}" must pass the runtime validator`,
        ).toBe(true);
      }
    });

    it(`accepts and rejects the same invalid ${kind} fixtures`, () => {
      for (const fixture of fixtures[kind].invalid) {
        expect(
          schemaValidators[kind](fixture.document),
          `${kind} "${fixture.name}" must fail the canonical schema`,
        ).toBe(false);
        expect(
          runtimeAccepts(kind, fixture.document),
          `${kind} "${fixture.name}" must fail the runtime validator`,
        ).toBe(false);
      }
    });
  }

  it('agrees on unknown fields, missing fields, wrong types and enum values', () => {
    const categories: Record<string, readonly string[]> = {
      'unknown-field': ['unknown-field', 'nested-unknown-field'],
      'missing-field': ['missing-field', 'failure-missing-reason'],
      'wrong-type': ['wrong-type'],
      'invalid-enum': [
        'invalid-enum',
        'failure-unknown-reason',
        'success-with-reason',
        'success-null-observed',
      ],
    };
    for (const kind of ['challenge', 'attestation'] as const) {
      for (const names of Object.values(categories)) {
        for (const fixture of fixtures[kind].invalid) {
          if (!names.includes(fixture.name)) {
            continue;
          }
          expect(schemaValidators[kind](fixture.document)).toBe(false);
          expect(runtimeAccepts(kind, fixture.document)).toBe(false);
        }
      }
    }
  });
});
