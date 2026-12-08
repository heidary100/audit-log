/**
 * Build-time guard shared by `vite.config.ts` and its unit tests.
 *
 * Vite can expose `import.meta.env.DEV === true` / `PROD === false` in an
 * artifact built with `NODE_ENV=development`, so `NODE_ENV` must not select the
 * build target. Every `vite build` invocation must explicitly set
 * `VITE_BUILD_TARGET=production`; the standard `pnpm build` script does so.
 */

export const PRODUCTION_BUILD_TARGET = 'production';

export interface BuildEnvironment {
  VITE_BUILD_TARGET?: string | undefined;
}

export class BuildGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuildGuardError';
  }
}

export function isProductionBuildTarget(env: BuildEnvironment): boolean {
  return env.VITE_BUILD_TARGET === PRODUCTION_BUILD_TARGET;
}

/**
 * Fail a build when the explicit production target is missing or different.
 * A dev server (`command === 'serve'`) is unaffected.
 */
export function assertBuildTarget(command: string, env: BuildEnvironment): void {
  if (command === 'build' && !isProductionBuildTarget(env)) {
    throw new BuildGuardError(
      'Console builds require VITE_BUILD_TARGET=production. ' +
        'The standard `pnpm build` script sets it; a bare `vite build` or ' +
        '`vite build --mode development` fails closed.',
    );
  }
}
