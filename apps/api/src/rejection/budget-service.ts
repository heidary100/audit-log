import type { Clock } from '../common/clock.js';

export interface RejectionBudgetConfig {
  readonly maxRows: number;
  readonly maxBytes: number;
  readonly writeRatePerSecond: number;
  readonly alertRatio: number;
  readonly reseedIntervalSeconds: number;
}

export interface RejectionBudgetCounts {
  readonly rows: number;
  readonly bytes: number;
}

export interface RejectionBudgetLimits {
  readonly maxRows?: number;
  readonly maxBytes?: number;
}

export type RejectionBudgetDecision =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'rate_limited'; readonly waitMs: number }
  | { readonly kind: 'hard_limit'; readonly limit: 'rows' | 'bytes' };

type HardLimit = false | 'rows' | 'bytes';

/**
 * Single-instance rejection-store budget. Row/byte counters increment only
 * when a new rejection row is stored; duplicates never call `recordStored`.
 * A hard limit pauses ingestion until an operator explicitly raises the
 * configured budget. The service never deletes rows, increases budgets or
 * auto-resumes. The write-rate bucket pauses only until the next refill.
 */
export class RejectionBudgetService {
  private maxRows: number;
  private maxBytes: number;
  private readonly writeRatePerSecond: number;
  private readonly alertRatio: number;
  private readonly reseedIntervalMs: number;
  private readonly clock: Clock;

  private rows = 0;
  private bytes = 0;
  private tokens: number;
  private lastRefillMs: number;
  private lastSeedMs: number;
  private hardPaused: HardLimit = false;

  constructor(config: RejectionBudgetConfig, clock: Clock) {
    this.maxRows = config.maxRows;
    this.maxBytes = config.maxBytes;
    this.writeRatePerSecond = config.writeRatePerSecond;
    this.alertRatio = config.alertRatio;
    this.reseedIntervalMs = config.reseedIntervalSeconds * 1000;
    this.clock = clock;
    this.tokens = config.writeRatePerSecond;
    this.lastRefillMs = clock.now();
    this.lastSeedMs = clock.now();
  }

  private refill(): void {
    const now = this.clock.now();
    const elapsedSeconds = Math.max(0, now - this.lastRefillMs) / 1000;
    this.tokens = Math.min(
      this.writeRatePerSecond,
      this.tokens + elapsedSeconds * this.writeRatePerSecond,
    );
    this.lastRefillMs = now;
  }

  /** Startup seed from the database; never auto-clears an existing pause. */
  seed(counts: RejectionBudgetCounts): void {
    this.rows = counts.rows;
    this.bytes = counts.bytes;
    this.lastSeedMs = this.clock.now();
    if (this.rows >= this.maxRows) {
      this.hardPaused = 'rows';
    } else if (this.bytes >= this.maxBytes) {
      this.hardPaused = 'bytes';
    }
  }

  evaluate(rowBytes: number): RejectionBudgetDecision {
    if (this.hardPaused !== false) {
      return { kind: 'hard_limit', limit: this.hardPaused };
    }
    if (this.rows >= this.maxRows) {
      this.hardPaused = 'rows';
      return { kind: 'hard_limit', limit: 'rows' };
    }
    if (this.bytes + rowBytes > this.maxBytes) {
      this.hardPaused = 'bytes';
      return { kind: 'hard_limit', limit: 'bytes' };
    }

    this.refill();
    if (this.tokens < 1) {
      return {
        kind: 'rate_limited',
        waitMs: Math.ceil(((1 - this.tokens) / this.writeRatePerSecond) * 1000),
      };
    }
    return { kind: 'allowed' };
  }

  /** Call only after a new row is durably stored. Never for duplicates. */
  recordStored(rowBytes: number): void {
    this.refill();
    this.tokens = Math.max(0, this.tokens - 1);
    this.rows += 1;
    this.bytes += rowBytes;
    if (this.rows >= this.maxRows) {
      this.hardPaused = 'rows';
    } else if (this.bytes >= this.maxBytes) {
      this.hardPaused = 'bytes';
    }
  }

  /** Periodic database re-seed; a due reseed can raise the pause, never clear it. */
  reseedIfDue(counts: RejectionBudgetCounts): boolean {
    const now = this.clock.now();
    if (now - this.lastSeedMs < this.reseedIntervalMs) {
      return false;
    }
    this.rows = counts.rows;
    this.bytes = counts.bytes;
    this.lastSeedMs = now;
    if (this.rows >= this.maxRows) {
      this.hardPaused = 'rows';
    } else if (this.bytes >= this.maxBytes) {
      this.hardPaused = 'bytes';
    }
    return true;
  }

  /**
   * Operator-only recovery. Raising the configured budget is an explicit
   * capacity decision; the service never does this itself.
   */
  operatorRecover(limits: RejectionBudgetLimits): void {
    if (limits.maxRows !== undefined) {
      this.maxRows = limits.maxRows;
    }
    if (limits.maxBytes !== undefined) {
      this.maxBytes = limits.maxBytes;
    }
    if (this.rows < this.maxRows && this.bytes < this.maxBytes) {
      this.hardPaused = false;
    }
  }

  get rowCount(): number {
    return this.rows;
  }

  get byteCount(): number {
    return this.bytes;
  }

  get rowBudgetRatio(): number {
    return this.rows / this.maxRows;
  }

  get byteBudgetRatio(): number {
    return this.bytes / this.maxBytes;
  }

  get rowAlertReached(): boolean {
    return this.rows >= this.maxRows * this.alertRatio;
  }

  get byteAlertReached(): boolean {
    return this.bytes >= this.maxBytes * this.alertRatio;
  }

  get paused(): boolean {
    return this.hardPaused !== false;
  }
}
