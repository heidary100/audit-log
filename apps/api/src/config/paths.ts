import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

/** Walk up until the pnpm workspace root is found. */
export function findRepositoryRoot(startDirectory: string): string {
  let current = resolve(startDirectory);
  for (;;) {
    if (existsSync(resolve(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      throw new Error('Repository root not found (pnpm-workspace.yaml missing)');
    }
    current = parent;
  }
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
