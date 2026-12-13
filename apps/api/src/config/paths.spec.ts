import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  findRepositoryRoot,
  resolveApplicationRoot,
  resolveFromRepositoryRoot,
} from './paths.js';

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

  it('prefers an absolute APP_ROOT for compiled runtime layouts', () => {
    expect(
      resolveApplicationRoot({
        startDirectory: '/does/not/matter',
        env: { APP_ROOT: '/app' },
      }),
    ).toBe('/app');
    expect(() =>
      resolveApplicationRoot({
        startDirectory: '/does/not/matter',
        env: { APP_ROOT: 'relative/app' },
      }),
    ).toThrow(/APP_ROOT must be an absolute path/);
  });

  it('uses process.env when no env object is supplied', () => {
    const previous = process.env['APP_ROOT'];
    process.env['APP_ROOT'] = '/from-process';
    try {
      expect(
        resolveApplicationRoot({ startDirectory: '/does/not/matter' }),
      ).toBe('/from-process');
    } finally {
      if (previous === undefined) {
        delete process.env['APP_ROOT'];
      } else {
        process.env['APP_ROOT'] = previous;
      }
    }
  });

  it('falls back to the workspace root when APP_ROOT is absent', () => {
    expect(
      resolveApplicationRoot({
        startDirectory: moduleDirectory,
        env: {},
      }),
    ).toBe(resolve(process.cwd(), '../..'));
    expect(
      resolveApplicationRoot({
        startDirectory: '/compiled/apps/api/dist-runtime/scripts',
        env: {},
        exists: (path) => path === '/compiled/pnpm-workspace.yaml',
      }),
    ).toBe('/compiled');
  });
});
