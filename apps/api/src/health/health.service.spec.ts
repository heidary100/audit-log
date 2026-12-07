import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthService } from './health.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

describe('HealthService', () => {
  const queryRawMock = vi.fn();
  let service: HealthService;

  beforeEach(() => {
    queryRawMock.mockReset();
    service = new HealthService({ $queryRaw: queryRawMock } as unknown as PrismaService);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('live() always reports ok', () => {
    expect(service.live()).toEqual({ status: 'ok' });
  });

  it('isDatabaseReady() resolves true when SELECT 1 succeeds and clears the timeout', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    queryRawMock.mockResolvedValue([{ '?column?': 1 }]);
    await expect(service.isDatabaseReady()).resolves.toBe(true);
    expect(clearTimeoutSpy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('isDatabaseReady() resolves false when the query rejects (database down) and clears the timeout', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    queryRawMock.mockRejectedValue(new Error('connection refused'));
    await expect(service.isDatabaseReady()).resolves.toBe(false);
    expect(clearTimeoutSpy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('isDatabaseReady() resolves false when the probe exceeds the timeout', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    queryRawMock.mockReturnValue(new Promise<never>(() => undefined));
    const ready = service.isDatabaseReady();
    const assertion = expect(ready).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    await assertion;
    expect(clearTimeoutSpy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
