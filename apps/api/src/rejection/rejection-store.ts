import type { RejectionBudgetDecision, RejectionBudgetService } from './budget-service.js';
import { buildRejectionDraft, type RejectionSource } from './rejection-builder.js';
import type { Queryable } from '../persistence/queryable.js';
import { insertRejection } from '../persistence/rejection-repository.js';

export type RejectionStoreOutcome =
  | { readonly class: 'stored'; readonly id: string; readonly receivedAt: Date }
  | { readonly class: 'duplicate'; readonly id: string; readonly receivedAt: Date }
  | { readonly class: 'budget_paused'; readonly decision: RejectionBudgetDecision }
  | { readonly class: 'dependency_unavailable'; readonly cause: string }
  | { readonly class: 'transient_failure'; readonly cause: string };

/**
 * Commit-before-ack rejection path. A hard/rate budget decision, an insert
 * failure or an unconfirmed duplicate returns a non-acknowledgeable outcome;
 * only a committed new row or a confirmed existing row may be acknowledged.
 * The budget increments exactly once, only for a new stored row.
 */
export async function persistRejection(
  db: Queryable,
  budget: RejectionBudgetService,
  source: RejectionSource,
): Promise<RejectionStoreOutcome> {
  const decision = budget.evaluate(source.rawBody.byteLength);
  if (decision.kind !== 'allowed') {
    return { class: 'budget_paused', decision };
  }

  const draft = buildRejectionDraft(source);
  const outcome = await insertRejection(db, draft);

  if (outcome.class === 'stored') {
    budget.recordStored(source.rawBody.byteLength);
    return { class: 'stored', id: outcome.id, receivedAt: outcome.receivedAt };
  }
  if (outcome.class === 'duplicate') {
    return { class: 'duplicate', id: outcome.id, receivedAt: outcome.receivedAt };
  }
  if (outcome.class === 'transient_failure') {
    return { class: 'transient_failure', cause: outcome.cause };
  }
  return { class: 'dependency_unavailable', cause: outcome.cause };
}
