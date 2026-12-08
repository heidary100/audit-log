import { describe, expect, it } from 'vitest';
import {
  BuildGuardError,
  PRODUCTION_BUILD_TARGET,
  assertBuildTarget,
  isProductionBuildTarget,
} from './build-guard.js';

describe('build target guard', () => {
  it('recognises only the exact production target', () => {
    expect(isProductionBuildTarget({})).toBe(false);
    expect(
      isProductionBuildTarget({ VITE_BUILD_TARGET: 'development' }),
    ).toBe(false);
    expect(
      isProductionBuildTarget({ VITE_BUILD_TARGET: PRODUCTION_BUILD_TARGET }),
    ).toBe(true);
  });

  it('fails a build without an explicit production target', () => {
    expect(() => assertBuildTarget('build', {})).toThrow(BuildGuardError);
    expect(() =>
      assertBuildTarget('build', { VITE_BUILD_TARGET: 'development' }),
    ).toThrow(BuildGuardError);
  });

  it('accepts a production-target build and any dev server', () => {
    expect(() =>
      assertBuildTarget('build', {
        VITE_BUILD_TARGET: PRODUCTION_BUILD_TARGET,
      }),
    ).not.toThrow();
    expect(() => assertBuildTarget('serve', {})).not.toThrow();
  });
});
