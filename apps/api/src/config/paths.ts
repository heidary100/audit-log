import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

/** Walk up until the pnpm workspace root is found. */
export function findRepositoryRoot(
  startDirectory: string,
  exists: (path: string) => boolean = existsSync,
): string {
  let current = resolve(startDirectory);
  for (;;) {
    if (exists(resolve(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error('Repository root not found (pnpm-workspace.yaml missing)');
    }
    current = parent;
  }
}

export interface ApplicationRootOptions {
  readonly startDirectory: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly exists?: (path: string) => boolean;
}

/**
 * Runtime application root. A production image sets `APP_ROOT` explicitly;
 * source-mode scripts fall back to walking up to `pnpm-workspace.yaml`.
 */
export function resolveApplicationRoot(
  options: ApplicationRootOptions,
): string {
  const env = options.env ?? process.env;
  const configured = env['APP_ROOT'];
  if (configured !== undefined && configured !== '') {
    if (!isAbsolute(configured)) {
      throw new Error('APP_ROOT must be an absolute path');
    }
    return resolve(configured);
  }
  return findRepositoryRoot(
    options.startDirectory,
    options.exists ?? existsSync,
  );
}

/** Resolve a relative path against the repository root, independent of CWD. */
export function resolveFromRepositoryRoot(
  startDirectory: string,
  filePath: string,
): string {
  if (isAbsolute(filePath)) {
    return filePath;
  }
  return resolve(findRepositoryRoot(startDirectory), filePath);
}
