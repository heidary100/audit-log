import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { findRepositoryRoot, resolveFromRepositoryRoot } from './paths.js';

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
const temporaryDirectory = mkdtempSync(join(tmpdir(), 'audit-paths-'));

afterAll(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe('repository path resolution', () => {
  it('finds the workspace root from source and dist-test module directories', () => {
    const root = findRepositoryRoot(moduleDirectory);
    expect(root).toBe(resolve(process.cwd(), '../..'));
  });

  it('resolves relative paths and preserves absolute paths', () => {
    expect(
      resolveFromRepositoryRoot(moduleDirectory, 'config/producer-registry.example.json'),
    ).toBe(resolve(process.cwd(), '../../config/producer-registry.example.json'));
    expect(resolveFromRepositoryRoot(moduleDirectory, '/tmp/absolute.json')).toBe(
      '/tmp/absolute.json',
    );
  });

  it('fails clearly when no workspace root exists', () => {
    expect(() => findRepositoryRoot(temporaryDirectory)).toThrow(
      /Repository root not found/,
    );
  });
});
