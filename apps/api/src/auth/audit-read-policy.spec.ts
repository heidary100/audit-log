import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createAuditReadPolicy,
  loadAuditReadPolicy,
  resolveAuditReadPolicyPath,
} from './audit-read-policy.js';

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'audit-read-policy-'));

afterAll(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function writePolicy(name: string, contents: string): string {
  const path = join(temporaryDirectory, name);
  writeFileSync(path, contents, 'utf8');
  return path;
}

function validRaw(): Record<string, unknown> {
  return {
    version: 1,
    roleMappings: [
      { role: 'audit.pilot-a.read', allowedProducerIds: ['pilot-a'] },
      { role: 'audit.pilot-b.read', allowedProducerIds: ['pilot-b', 'pilot-shared'] },
    ],
  };
}

describe('createAuditReadPolicy', () => {
  it('resolves sorted unique producerIds for matched roles', () => {
    const policy = createAuditReadPolicy(validRaw());
    expect(policy.version).toBe(1);
    expect(policy.roleMappings).toHaveLength(2);
    expect(policy.resolveAllowedProducers(['audit.pilot-b.read', 'audit.pilot-a.read'])).toEqual([
      'pilot-a',
      'pilot-b',
      'pilot-shared',
    ]);
    expect(policy.resolveAllowedProducers(['unrelated.role'])).toEqual([]);
  });

  it.each([
    ['null', null],
    ['array', []],
    ['string', 'policy'],
  ])('rejects a %s root', (_label, root) => {
    expect(() => createAuditReadPolicy(root)).toThrow('Audit read policy root must be an object');
  });

  it('rejects unknown root fields and unsupported versions', () => {
    expect(() => createAuditReadPolicy({ ...validRaw(), extra: true })).toThrow(
      /root has unknown fields: extra/,
    );
    expect(() => createAuditReadPolicy({ ...validRaw(), version: 2 })).toThrow(
      'Audit read policy version must be 1',
    );
  });

  it.each([
    ['missing', undefined],
    ['non-array', {}],
    ['empty', []],
  ])('rejects %s roleMappings', (_label, roleMappings) => {
    const raw = validRaw();
    if (roleMappings === undefined) {
      delete raw['roleMappings'];
    } else {
      raw['roleMappings'] = roleMappings;
    }
    expect(() => createAuditReadPolicy(raw)).toThrow(
      /roleMappings must be a non-empty array/,
    );
  });

  it('rejects non-object mapping entries and unknown mapping fields', () => {
    expect(() =>
      createAuditReadPolicy({ version: 1, roleMappings: ['bad'] }),
    ).toThrow(/roleMappings\[0\] must be an object/);
    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [{ role: 'audit.read', allowedProducerIds: ['pilot-a'], extra: 1 }],
      }),
    ).toThrow(/roleMappings\[0\] has unknown fields: extra/);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['whitespace-only', '   '],
    ['untrimmed', ' audit.read '],
    ['non-string', 42],
  ])('rejects %s role names', (_label, role) => {
    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [{ role, allowedProducerIds: ['pilot-a'] }],
      }),
    ).toThrow(/roleMappings\[0\]\.role must be a trimmed non-empty string/);
  });

  it('rejects wildcard roles and duplicate role entries', () => {
    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [{ role: 'audit.*', allowedProducerIds: ['pilot-a'] }],
      }),
    ).toThrow(/must not contain wildcard characters/);

    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [
          { role: 'audit.pilot-a.read', allowedProducerIds: ['pilot-a'] },
          { role: 'audit.pilot-a.read', allowedProducerIds: ['pilot-b'] },
        ],
      }),
    ).toThrow(/duplicate role: audit\.pilot-a\.read/);
  });

  it.each([
    ['missing', undefined],
    ['non-array', 'pilot-a'],
    ['empty', []],
  ])('rejects %s allowedProducerIds', (_label, allowedProducerIds) => {
    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [{ role: 'audit.pilot-a.read', allowedProducerIds }],
      }),
    ).toThrow(/allowedProducerIds must be a non-empty array/);
  });

  it('rejects invalid or duplicate producerIds within a mapping', () => {
    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [{ role: 'audit.pilot-a.read', allowedProducerIds: ['Pilot_A'] }],
      }),
    ).toThrow(/allowedProducerIds\[0\] must be lowercase kebab-case/);

    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [{ role: 'audit.pilot-a.read', allowedProducerIds: [123] }],
      }),
    ).toThrow(/allowedProducerIds\[0\] must be lowercase kebab-case/);

    expect(() =>
      createAuditReadPolicy({
        version: 1,
        roleMappings: [{ role: 'audit.pilot-a.read', allowedProducerIds: ['pilot-a', 'pilot-a'] }],
      }),
    ).toThrow(/duplicate producerId: pilot-a/);
  });
});

describe('loadAuditReadPolicy', () => {
  it('loads the checked-in example policy file via repository-relative path', () => {
    const resolved = resolveAuditReadPolicyPath('config/audit-read-policy.example.json');
    expect(resolved.endsWith('/config/audit-read-policy.example.json')).toBe(true);
    const policy = loadAuditReadPolicy('config/audit-read-policy.example.json');
    expect(policy.resolveAllowedProducers(['audit.pilot-product.read'])).toEqual([
      'pilot-product-staging',
    ]);
  });

  it('fails closed on missing or invalid JSON policy files', () => {
    expect(() => loadAuditReadPolicy(join(temporaryDirectory, 'missing.json'))).toThrow(
      /missing or unreadable/,
    );
    const malformed = writePolicy('bad.json', '{not-json');
    expect(() => loadAuditReadPolicy(malformed)).toThrow(/not valid JSON/);
  });
});
