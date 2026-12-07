import type { Clock } from '../common/clock.js';

/**
 * First-party in-memory fixed-window limiter for `/v1`. It is keyed by the
 * direct peer address, prunes expired windows lazily and hard-bounds the map
 * with `maxKeys` (expired first, then oldest insertion). This is a
 * development-only best-effort control: no distributed or multi-replica
 * guarantee is claimed, and eviction means it is not a hard security boundary.
 */

export interface RateLimitOptions {
  readonly windowSeconds: number;
  readonly maxRequests: number;
  readonly maxKeys: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
}

interface WindowState {
  readonly startsAtMs: number;
  count: number;
}

export function validateRateLimitOptions(options: RateLimitOptions): void {
  for (const [name, value] of [
    ['windowSeconds', options.windowSeconds],
    ['maxRequests', options.maxRequests],
    ['maxKeys', options.maxKeys],
  ] as const) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`Query rate-limit ${name} must be a positive integer`);
    }
  }
}

export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, WindowState>();

  private readonly windowMs: number;

  private readonly maxRequests: number;

  private readonly maxKeys: number;

  private readonly clock: Clock;

  constructor(options: RateLimitOptions, clock: Clock) {
    validateRateLimitOptions(options);
    this.windowMs = options.windowSeconds * 1_000;
    this.maxRequests = options.maxRequests;
    this.maxKeys = options.maxKeys;
    this.clock = clock;
  }

  get size(): number {
    return this.windows.size;
  }

  /**
   * Count one request for `key`. Expired windows are removed on access; when
   * the key cap is reached, all expired windows are pruned and then the
   * oldest remaining insertion is evicted.
   */
  check(key: string): RateLimitDecision {
    const now = this.clock.now();
    const existing = this.windows.get(key);
    if (existing !== undefined && now - existing.startsAtMs >= this.windowMs) {
      this.windows.delete(key);
    }

    const current = this.windows.get(key);
    if (current === undefined) {
      if (this.windows.size >= this.maxKeys) {
        this.pruneExpired(now);
        if (this.windows.size >= this.maxKeys) {
          const oldest = this.windows.keys().next();
          this.windows.delete(oldest.value as string);
        }
      }
      this.windows.set(key, { startsAtMs: now, count: 1 });
      return { allowed: true, retryAfterSeconds: 0 };
    }

    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((current.startsAtMs + this.windowMs - now) / 1_000),
    );
    if (current.count >= this.maxRequests) {
      return { allowed: false, retryAfterSeconds };
    }
    current.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private pruneExpired(now: number): void {
    for (const [key, state] of this.windows) {
      if (now - state.startsAtMs >= this.windowMs) {
        this.windows.delete(key);
      }
    }
  }
}
