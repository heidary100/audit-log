# ADR-0008: Bulk operations — one event per item and a batch result derived at query time

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval. Batch derivation and namespacing were **owner-directed** in Phase 1.5; this is not an approval. |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0006](0006-append-only-records.md), [ADR-0012](0012-trusted-producer-identity.md), [event-contract.md §6](../event-contract.md#6-batch-semantics), [data-model.md §4](../data-model.md#4-batch-result-derivation-no-stored-summary) |

The filename keeps "batch-summary" to avoid a rename; the title reflects
the current decision.

## Context and problem

Bulk operations can partially succeed (FR-09, FR-10). Auditors need
per-item detail and an accurate overall result, including whether the batch
is complete. Phase 1 had three problems:

- It stored a mutable summary row whose outcome enum had no "incomplete"
  state.
- It keyed batches by free-text IDs.
- It needed `UPDATE` privileges.

## Decision

- Every item, **successful or failed**, emits exactly one event with
  `batch.batchId` (**UUID**), `batch.sequence` (0-based) and `batch.total`
  (required, identical on every item). An aborted bulk operation emits
  `FAILURE` events for the remaining items.
- The per-event outcome stays binary.
- Batches are namespaced by the **trusted `producerId`** (ADR-0012). The
  database enforces a unique `(producerId, batchId, sequence)`, and
  `sequence < total` is a semantic rule. Violations are recorded as
  rejections.
- The **batch result is derived at query time** from stored items and
  attributed rejections; there is no stored summary:
  - `INTEGRITY_ERROR`: any inconsistency;
  - `IN_PROGRESS` / `INCOMPLETE`: fewer items than declared (recent or
    stale);
  - `COMPLETE`: all positions observed, with an overall outcome of
    `SUCCESS`, `PARTIAL` or `FAILURE`.

  The outcome is null unless the batch is complete.
- API: `GET /v1/producers/{producerId}/batches/{batchId}`.
- Monitoring: periodic gauges for incomplete and integrity-error batches.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Stored summary row with upserted counters (Phase 1) | Rejected | Mutable state, privilege conflict, contention, no incomplete state |
| One large batch event | Rejected | Items cannot be queried individually; size limits |
| Explicit producer completion message | Not needed | The declared `total` determines completeness |
| `PARTIAL` per event | Rejected | — |

## Rationale

A derived result cannot contradict the events it is derived from. The
declared total makes incompleteness detectable without a completion
message.

**Evidence limitation:** FR-10 originally read "batch summary record". The
Phase 1.5 review found no evidence that a persisted row is required, but the
brief is not in the repository. If the brief requires a stored record, this
ADR must be revisited (Q-02 in the
[technical-team review](../technical-team-review.md#19-questions-for-the-technical-team)).

## Consequences

- **Positive:** a 2-of-150 batch is never `SUCCESS`; integrity problems are
  visible; no counters, row locks or `UPDATE` privileges.
- **Negative:**
  - One aggregate query per request; it is cheap with the
    `(producerId, batchId)` index at the expected volume, but the batch size
    is open (O6).
  - Producers must know `total` up front.
  - The staleness threshold needs a value (T9).
  - A rejection without a parseable `batchId` cannot be attributed, so its
    batch shows `INCOMPLETE` rather than `INTEGRITY_ERROR`.

## Security and operational implications

- Namespacing by `producerId` prevents one producer from injecting items
  into, or colliding with, another producer's batch. This depends on T1.
- Alerting on integrity-error and stale-incomplete gauges is an operations
  task (dashboards deferred).

## Dependencies

ADR-0012 (trusted `producerId`); ADR-0002 (partial unique index); ADR-0009
(batches archived together).

## Open questions

- O6 (maximum batch size), T9 (`BATCH_STALE_AFTER_SECONDS`).
- R-04 (archive attributed rejections with their batch).
- R-06 (classification of concurrent duplicate batch items).

## Revision history

- Phase 1.5: findings F-05, F-06, F-07, F-30, F-33. FR-10 reworded from
  "summary record" to "accurate, retrievable batch result".
- 2026-12-06: restructured; the evidence limitation and attribution limits
  made explicit.
