import { describe, expect, it } from 'vitest';
import { FixedWindowRateLimiter, validateRateLimitOptions } from './rate-limiter.js';

class FakeClock {
  value = 0;

  now(): number {
    return this.value;
  }
}

describe('validateRateLimitOptions', () => {
  it('accepts positive integers', () => {
    expect(() =>
      validateRateLimitOptions({ windowSeconds: 60, maxRequests: 120, maxKeys: 10 }),
    ).not.toThrow();
  });

  it.each([
    ['windowSeconds', { windowSeconds: 0, maxRequests: 1, maxKeys: 1 }],
    ['maxRequests', { windowSeconds: 1, maxRequests: -1, maxKeys: 1 }],
    ['maxKeys', { windowSeconds: 1, maxRequests: 1, maxKeys: 1.5 }],
  ])('rejects an invalid %s', (name, options) => {
    expect(() => validateRateLimitOptions(options)).toThrow(new RegExp(name));
  });
});

describe('FixedWindowRateLimiter', () => {
  function limiter(options = { windowSeconds: 60, maxRequests: 2, maxKeys: 2 }) {
    const clock = new FakeClock();
    return { clock, limiter: new FixedWindowRateLimiter(options, clock) };
  }

  it('allows requests within the limit and rejects the next one with Retry-After', () => {
    const { limiter: instance, clock } = limiter();
    expect(instance.check('a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(instance.check('a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    clock.value = 30_000;
    expect(instance.check('a')).toEqual({ allowed: false, retryAfterSeconds: 30 });
  });

  it('rolls the window over after it expires', () => {
    const { limiter: instance, clock } = limiter();
    instance.check('a');
    instance.check('a');
    clock.value = 60_000;
    expect(instance.check('a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  it('prunes expired windows when the key cap is reached', () => {
    const { limiter: instance, clock } = limiter();
    instance.check('a');
    instance.check('b');
    clock.value = 60_000;
    expect(instance.check('c')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(instance.size).toBe(1);
  });

  it('evicts the oldest insertion when all windows are live at the cap', () => {
    const { limiter: instance } = limiter();
    instance.check('a');
    instance.check('b');
    instance.check('c');
    expect(instance.size).toBe(2);
    expect(instance.check('a')).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(instance.size).toBe(2);
  });

  it('computes a non-negative integer Retry-After', () => {
    const { limiter: instance, clock } = limiter();
    instance.check('a');
    instance.check('a');
    clock.value = 59_500;
    const decision = instance.check('a');
    expect(decision.allowed).toBe(false);
    expect(Number.isInteger(decision.retryAfterSeconds)).toBe(true);
    expect(decision.retryAfterSeconds).toBe(1);
  });

  it('fails construction with invalid configuration', () => {
    expect(
      () =>
        new FixedWindowRateLimiter(
          { windowSeconds: 0, maxRequests: 1, maxKeys: 1 },
          new FakeClock(),
        ),
    ).toThrow(/windowSeconds/);
  });
});
