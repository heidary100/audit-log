import { describe, expect, it } from 'vitest';
import { RejectionBudgetService } from './budget-service.js';
import { assertRejectionBudgetStartupAllowed } from './startup.js';

function budget(maxRows: number): RejectionBudgetService {
  return new RejectionBudgetService(
    {
      maxRows,
      maxBytes: 1_000_000,
      writeRatePerSecond: 10,
      alertRatio: 0.8,
      reseedIntervalSeconds: 60,
    },
    { now: () => 1000 },
  );
}

describe('assertRejectionBudgetStartupAllowed', () => {
  it('allows startup below the hard budget', () => {
    const service = budget(10);
    service.seed({ rows: 9, bytes: 100 });
    expect(() => assertRejectionBudgetStartupAllowed(service)).not.toThrow();
  });

  it('refuses startup when the seeded budget is hard-paused', () => {
    const service = budget(10);
    service.seed({ rows: 10, bytes: 100 });
    expect(() => assertRejectionBudgetStartupAllowed(service)).toThrow(
      /consumer startup refused/,
    );
  });

  it('refuses startup when the seeded byte budget is exhausted', () => {
    const service = budget(10);
    service.seed({ rows: 1, bytes: 1_000_000 });
    expect(() => assertRejectionBudgetStartupAllowed(service)).toThrow(/startup refused/);
  });
});
