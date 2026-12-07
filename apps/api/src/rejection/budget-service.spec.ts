import { describe, expect, it } from 'vitest';
import type { Clock } from '../common/clock.js';
import { RejectionBudgetService } from './budget-service.js';

class TestClock implements Clock {
  private current = 1_000;

  now(): number {
    return this.current;
  }

  advance(milliseconds: number): void {
    this.current += milliseconds;
  }
}

function service(overrides: Partial<ConstructorParameters<typeof RejectionBudgetService>[0]> = {}) {
  const clock = new TestClock();
  return {
    clock,
    budget: new RejectionBudgetService(
      {
        maxRows: 10,
        maxBytes: 1000,
        writeRatePerSecond: 2,
        alertRatio: 0.5,
        reseedIntervalSeconds: 60,
        ...overrides,
      },
      clock,
    ),
  };
}

describe('RejectionBudgetService', () => {
  it('starts empty, unpaused and unaltered', () => {
    const { budget } = service();
    expect(budget.rowCount).toBe(0);
    expect(budget.byteCount).toBe(0);
    expect(budget.rowBudgetRatio).toBe(0);
    expect(budget.byteBudgetRatio).toBe(0);
    expect(budget.rowAlertReached).toBe(false);
    expect(budget.byteAlertReached).toBe(false);
    expect(budget.paused).toBe(false);
  });

  it('exposes row and byte alert thresholds independently', () => {
    const { budget } = service();
    budget.seed({ rows: 5, bytes: 0 });
    expect(budget.rowAlertReached).toBe(true);
    expect(budget.byteAlertReached).toBe(false);
    budget.seed({ rows: 0, bytes: 500 });
    expect(budget.rowAlertReached).toBe(false);
    expect(budget.byteAlertReached).toBe(true);
  });

  it('allows writes below the limits and increments only on a stored row', () => {
    const { budget } = service();
    expect(budget.evaluate(100)).toEqual({ kind: 'allowed' });
    budget.recordStored(100);
    expect(budget.rowCount).toBe(1);
    expect(budget.byteCount).toBe(100);
    expect(budget.rowBudgetRatio).toBe(0.1);
    expect(budget.byteBudgetRatio).toBe(0.1);
    expect(budget.rowAlertReached).toBe(false);
    expect(budget.byteAlertReached).toBe(false);
  });

  it('temporarily rate-limits and resumes after refill without incrementing budget', () => {
    const { budget, clock } = service();
    budget.recordStored(10);
    budget.recordStored(10);
    expect(budget.evaluate(10)).toEqual({ kind: 'rate_limited', waitMs: 500 });
    expect(budget.rowCount).toBe(2);
    expect(budget.byteCount).toBe(20);
    clock.advance(500);
    expect(budget.evaluate(10)).toEqual({ kind: 'allowed' });
  });

  it('never goes below zero tokens and treats a backwards clock as no elapsed time', () => {
    const { budget, clock } = service({ writeRatePerSecond: 1 });
    budget.recordStored(1);
    budget.recordStored(1);
    expect(budget.evaluate(1)).toEqual({ kind: 'rate_limited', waitMs: 1000 });
    clock.advance(-500);
    expect(budget.evaluate(1)).toEqual({ kind: 'rate_limited', waitMs: 1000 });
  });

  it('caps tokens at the configured burst capacity', () => {
    const { budget, clock } = service({ writeRatePerSecond: 2 });
    clock.advance(10_000);
    expect(budget.evaluate(1)).toEqual({ kind: 'allowed' });
    budget.recordStored(1);
    budget.recordStored(1);
    expect(budget.evaluate(1)).toEqual({ kind: 'rate_limited', waitMs: 500 });
  });

  it('pauses on the row hard limit and stays paused', () => {
    const { budget } = service({ maxRows: 1 });
    expect(budget.evaluate(1)).toEqual({ kind: 'allowed' });
    budget.recordStored(1);
    expect(budget.paused).toBe(true);
    expect(budget.evaluate(1)).toEqual({ kind: 'hard_limit', limit: 'rows' });
    expect(budget.rowCount).toBe(1);
    expect(budget.byteCount).toBe(1);
  });

  it('detects the row limit in evaluate after an explicit budget change', () => {
    const { budget } = service();
    budget.seed({ rows: 1, bytes: 0 });
    budget.operatorRecover({ maxRows: 1 });
    expect(budget.evaluate(1)).toEqual({ kind: 'hard_limit', limit: 'rows' });
    expect(budget.paused).toBe(true);
  });

  it('pauses on the byte hard limit both before and after a write', () => {
    const before = service({ maxBytes: 100 }).budget;
    expect(before.evaluate(101)).toEqual({ kind: 'hard_limit', limit: 'bytes' });
    expect(before.evaluate(1)).toEqual({ kind: 'hard_limit', limit: 'bytes' });

    const after = service({ maxBytes: 100 }).budget;
    expect(after.evaluate(100)).toEqual({ kind: 'allowed' });
    after.recordStored(100);
    expect(after.paused).toBe(true);
    expect(after.evaluate(1)).toEqual({ kind: 'hard_limit', limit: 'bytes' });
    expect(after.rowAlertReached).toBe(false);
    expect(after.byteAlertReached).toBe(true);
  });

  it('seeds from the database and can raise the pause but not clear it', () => {
    const rows = service().budget;
    rows.seed({ rows: 10, bytes: 0 });
    expect(rows.paused).toBe(true);
    expect(rows.evaluate(1)).toEqual({ kind: 'hard_limit', limit: 'rows' });

    const bytes = service().budget;
    bytes.seed({ rows: 0, bytes: 1000 });
    expect(bytes.paused).toBe(true);
    expect(bytes.evaluate(1)).toEqual({ kind: 'hard_limit', limit: 'bytes' });

    const clear = service().budget;
    clear.seed({ rows: 1, bytes: 1 });
    expect(clear.paused).toBe(false);
  });

  it('reseeds only when due and keeps hard pauses latched', () => {
    const { budget, clock } = service({ reseedIntervalSeconds: 60 });
    expect(budget.reseedIfDue({ rows: 1, bytes: 1 })).toBe(false);
    clock.advance(59_999);
    expect(budget.reseedIfDue({ rows: 1, bytes: 1 })).toBe(false);
    clock.advance(1);
    expect(budget.reseedIfDue({ rows: 1, bytes: 1 })).toBe(true);
    expect(budget.rowCount).toBe(1);

    const rowsService = service();
    rowsService.clock.advance(60_000);
    expect(rowsService.budget.reseedIfDue({ rows: 10, bytes: 0 })).toBe(true);
    expect(rowsService.budget.paused).toBe(true);

    const bytesService = service();
    bytesService.clock.advance(60_000);
    expect(bytesService.budget.reseedIfDue({ rows: 0, bytes: 1000 })).toBe(true);
    expect(bytesService.budget.paused).toBe(true);
  });

  it('requires an operator to raise a hard limit before resuming', () => {
    const { budget } = service({ maxRows: 1 });
    budget.evaluate(1);
    budget.recordStored(1);
    expect(budget.paused).toBe(true);

    budget.operatorRecover({});
    expect(budget.paused).toBe(true);

    budget.operatorRecover({ maxRows: 2 });
    expect(budget.paused).toBe(false);

    const bytes = service({ maxBytes: 10 }).budget;
    bytes.evaluate(10);
    bytes.recordStored(10);
    bytes.operatorRecover({ maxBytes: 20 });
    expect(bytes.paused).toBe(false);
  });
});
