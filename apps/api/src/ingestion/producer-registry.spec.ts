import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createProducerRegistry, loadProducerRegistry } from './producer-registry.js';

const temporaryDirectory = mkdtempSync(join(tmpdir(), 'audit-registry-'));

afterAll(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function writeRegistry(name: string, contents: string): string {
  const path = join(temporaryDirectory, name);
  writeFileSync(path, contents, 'utf8');
  return path;
}

function validRegistry(): Record<string, unknown> {
  return {
    developmentOnly: true,
    producers: [
      {
        brokerUserId: 'audit-producer-dev',
        producerId: 'admin-console-dev',
        allowedSources: [{ product: 'admin-console', environment: 'development' }],
      },
    ],
  };
}

describe('createProducerRegistry', () => {
  it('builds lookup helpers for a valid development registry', () => {
    const registry = createProducerRegistry(validRegistry(), 'development');

    expect(registry.developmentOnly).toBe(true);
    expect(registry.entries).toHaveLength(1);
    const entry = registry.resolve('audit-producer-dev');
    expect(entry?.producerId).toBe('admin-console-dev');
    expect(registry.resolve('unknown')).toBeUndefined();
    expect(
      registry.isSourceAuthorized(entry!, {
        product: 'admin-console',
        environment: 'development',
      }),
    ).toBe(true);
  });

  it.each([
    ['a different product', { product: 'billing-admin', environment: 'development' as const }],
    ['a different environment', { product: 'admin-console', environment: 'production' as const }],
  ])('rejects authorization for %s', (_label, source) => {
    const registry = createProducerRegistry(validRegistry(), 'development');
    expect(registry.isSourceAuthorized(registry.entries[0]!, source)).toBe(false);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'registry'],
  ])('rejects a %s root', (_label, root) => {
    expect(() => createProducerRegistry(root, 'development')).toThrow(
      'Producer registry root must be an object',
    );
  });

  it('rejects unknown root fields', () => {
    expect(() =>
      createProducerRegistry({ ...validRegistry(), extra: true }, 'development'),
    ).toThrow(/root has unknown fields: extra/);
  });

  it.each([
    ['missing', undefined],
    ['a string', 'true'],
  ])('rejects a registry whose developmentOnly marker is %s', (_label, value) => {
    const registry = validRegistry();
    if (value === undefined) {
      delete registry['developmentOnly'];
    } else {
      registry['developmentOnly'] = value;
    }
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /Producer registry developmentOnly must be a boolean/,
    );
  });

  it.each([
    ['missing', undefined],
    ['not an array', {}],
    ['empty', []],
  ])('rejects producers that are %s', (_label, producers) => {
    const registry = validRegistry();
    if (producers === undefined) {
      delete registry['producers'];
    } else {
      registry['producers'] = producers;
    }
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /producers must be a non-empty array/,
    );
  });

  it('rejects a non-object producer entry', () => {
    const registry = validRegistry();
    registry['producers'] = ['entry'];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /producers\[0\] must be an object/,
    );
  });

  it('rejects unknown producer entry fields', () => {
    const registry = validRegistry();
    registry['producers'] = [{ ...validEntry(), extra: true }];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /producers\[0\] has unknown fields: extra/,
    );
  });

  it.each(['brokerUserId', 'producerId'])('rejects a missing/empty %s', (field) => {
    for (const value of [undefined, '', '   ', 42]) {
      const entry = validEntry();
      if (value === undefined) {
        delete entry[field];
      } else {
        entry[field] = value;
      }
      const registry = validRegistry();
      registry['producers'] = [entry];
      expect(() => createProducerRegistry(registry, 'development')).toThrow(
        new RegExp(`producers\\[0\\]\\.${field} must be a non-empty string`),
      );
    }
  });

  it('rejects a non-kebab-case producerId', () => {
    const registry = validRegistry();
    registry['producers'] = [{ ...validEntry(), producerId: 'Admin_Console' }];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /producers\[0\]\.producerId must be lowercase kebab-case/,
    );
  });

  it.each([
    ['missing', undefined],
    ['not an array', {}],
    ['empty', []],
  ])('rejects allowedSources that are %s', (_label, sources) => {
    const entry = validEntry();
    if (sources === undefined) {
      delete entry['allowedSources'];
    } else {
      entry['allowedSources'] = sources;
    }
    const registry = validRegistry();
    registry['producers'] = [entry];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /producers\[0\]\.allowedSources must be a non-empty array/,
    );
  });

  it('rejects a non-object allowed source', () => {
    const entry = validEntry();
    entry['allowedSources'] = ['source'];
    const registry = validRegistry();
    registry['producers'] = [entry];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /producers\[0\]\.allowedSources\[0\] must be an object/,
    );
  });

  it('rejects unknown allowed-source fields', () => {
    const entry = validEntry();
    entry['allowedSources'] = [{ product: 'admin-console', environment: 'development', extra: 1 }];
    const registry = validRegistry();
    registry['producers'] = [entry];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /allowedSources\[0\] has unknown fields: extra/,
    );
  });

  it.each(['product', 'environment'])('rejects a missing/empty source %s', (field) => {
    for (const value of [undefined, '', 42]) {
      const source = { product: 'admin-console', environment: 'development' } as Record<string, unknown>;
      if (value === undefined) {
        delete source[field];
      } else {
        source[field] = value;
      }
      const entry = validEntry();
      entry['allowedSources'] = [source];
      const registry = validRegistry();
      registry['producers'] = [entry];
      expect(() => createProducerRegistry(registry, 'development')).toThrow(
        new RegExp(`allowedSources\\[0\\]\\.${field} must be a non-empty string`),
      );
    }
  });

  it.each(['Admin-Console', '-leading', 'admin_console', 'a'.repeat(65)])(
    'rejects the non-kebab-case product %s',
    (product) => {
      const entry = validEntry();
      entry['allowedSources'] = [{ product, environment: 'development' }];
      const registry = validRegistry();
      registry['producers'] = [entry];
      expect(() => createProducerRegistry(registry, 'development')).toThrow(
        /allowedSources\[0\]\.product must be lowercase kebab-case/,
      );
    },
  );

  it('rejects an unsupported environment', () => {
    const entry = validEntry();
    entry['allowedSources'] = [{ product: 'admin-console', environment: 'qa' }];
    const registry = validRegistry();
    registry['producers'] = [entry];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /allowedSources\[0\]\.environment must be production, staging or development/,
    );
  });

  it('rejects a duplicate allowed source', () => {
    const entry = validEntry();
    entry['allowedSources'] = [
      { product: 'admin-console', environment: 'development' },
      { product: 'admin-console', environment: 'development' },
    ];
    const registry = validRegistry();
    registry['producers'] = [entry];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /has a duplicate allowed source/,
    );
  });

  it('rejects a duplicate brokerUserId', () => {
    const registry = validRegistry();
    registry['producers'] = [validEntry(), { ...validEntry(), producerId: 'other-producer' }];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /duplicate brokerUserId: audit-producer-dev/,
    );
  });

  it('rejects a duplicate producerId', () => {
    const registry = validRegistry();
    registry['producers'] = [validEntry(), { ...validEntry(), brokerUserId: 'other-broker' }];
    expect(() => createProducerRegistry(registry, 'development')).toThrow(
      /duplicate producerId: admin-console-dev/,
    );
  });

  it('rejects a development registry, dev brokerUserId, or development source when NODE_ENV=production', () => {
    expect(() => createProducerRegistry(validRegistry(), 'production')).toThrow(
      /NODE_ENV=production cannot use a developmentOnly: true producer registry/,
    );

    expect(() =>
      createProducerRegistry(
        {
          developmentOnly: false,
          producers: [
            {
              brokerUserId: 'audit-producer-dev',
              producerId: 'pilot-product-staging',
              allowedSources: [{ product: 'pilot-product', environment: 'staging' }],
            },
          ],
        },
        'production',
      ),
    ).toThrow(/cannot use development\/placeholder brokerUserId in production/);

    expect(() =>
      createProducerRegistry(
        {
          developmentOnly: false,
          producers: [
            {
              brokerUserId: 'audit-pilot-staging',
              producerId: 'pilot-product-staging',
              allowedSources: [{ product: 'pilot-product', environment: 'development' }],
            },
          ],
        },
        'production',
      ),
    ).toThrow(/cannot authorize development source environments in production/);
  });

  it('accepts a non-development registry in NODE_ENV=production', () => {
    const registry = loadProducerRegistry(
      'config/producer-registry.staging.example.json',
      'production',
    );
    expect(registry.developmentOnly).toBe(false);
    expect(registry.resolve('audit-pilot-product-staging')?.producerId).toBe(
      'pilot-product-staging',
    );
  });
});

describe('loadProducerRegistry', () => {
  it('loads the checked-in example registry', () => {
    const registry = loadProducerRegistry('config/producer-registry.example.json', 'development');
    expect(registry.resolve('audit-producer-dev')?.producerId).toBe('admin-console-dev');
  });

  it('fails clearly for a missing file', () => {
    expect(() =>
      loadProducerRegistry(join(temporaryDirectory, 'missing.json'), 'development'),
    ).toThrow(/Producer registry file is missing or unreadable/);
  });

  it('fails clearly for invalid JSON', () => {
    const path = writeRegistry('invalid.json', '{not json');
    expect(() => loadProducerRegistry(path, 'development')).toThrow(
      /Producer registry file is not valid JSON/,
    );
  });

  it('fails for an invalid registry in the file', () => {
    const path = writeRegistry('invalid-entry.json', JSON.stringify({ developmentOnly: true, producers: [] }));
    expect(() => loadProducerRegistry(path, 'development')).toThrow(
      /producers must be a non-empty array/,
    );
  });
});

function validEntry(): Record<string, unknown> {
  return {
    brokerUserId: 'audit-producer-dev',
    producerId: 'admin-console-dev',
    allowedSources: [{ product: 'admin-console', environment: 'development' }],
  };
}
