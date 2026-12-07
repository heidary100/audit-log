import { afterEach, describe, expect, it, vi } from 'vitest';
import { SystemClock, SystemSleeper, backoffDelay, sleepWithBackoff } from './clock.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('SystemClock', () => {
  it('reads the system clock', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T00:00:00.000Z'));
    expect(new SystemClock().now()).toBe(Date.parse('2026-12-07T00:00:00.000Z'));
  });
});

describe('SystemSleeper', () => {
  it('resolves only after the requested delay', async () => {
    vi.useFakeTimers();
    let resolved = false;
    const promise = new SystemSleeper().sleep(250).then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(249);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(resolved).toBe(true);
  });
});

describe('backoffDelay', () => {
  it('uses the default exponential factor', () => {
    expect(backoffDelay(0, { initialMs: 1000, maxMs: 30000 })).toBe(1000);
    expect(backoffDelay(1, { initialMs: 1000, maxMs: 30000 })).toBe(2000);
    expect(backoffDelay(2, { initialMs: 1000, maxMs: 30000 })).toBe(4000);
  });

  it('caps the delay at maxMs', () => {
    expect(backoffDelay(10, { initialMs: 1000, maxMs: 30000 })).toBe(30000);
    expect(backoffDelay(Number.MAX_SAFE_INTEGER, { initialMs: 1000, maxMs: 30000 })).toBe(30000);
  });

  it('treats a negative attempt as zero', () => {
    expect(backoffDelay(-1, { initialMs: 250, maxMs: 30000 })).toBe(250);
  });

  it('honours a custom factor', () => {
    expect(backoffDelay(2, { initialMs: 100, maxMs: 30000, factor: 1.5 })).toBe(225);
  });
});

describe('sleepWithBackoff', () => {
  it('awaits the computed exponential delay', async () => {
    const sleep = vi.fn(async () => undefined);
    await sleepWithBackoff({ sleep }, 2, { initialMs: 200, maxMs: 5000 });
    expect(sleep).toHaveBeenCalledWith(800);
  });
});
