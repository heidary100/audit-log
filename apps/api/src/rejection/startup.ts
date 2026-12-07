import type { RejectionBudgetService } from './budget-service.js';

/**
 * Startup gate: if the seeded rejection-store budget is already hard-paused,
 * refuse to start the consumer. Recovery is an explicit operator capacity
 * action; there is no runtime control API and no automatic budget increase.
 */
export function assertRejectionBudgetStartupAllowed(budget: RejectionBudgetService): void {
  if (budget.paused) {
    throw new Error(
      'Rejection store budget is exhausted; consumer startup refused until an operator raises the configured budget',
    );
  }
}
