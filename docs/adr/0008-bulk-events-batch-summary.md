# ADR-0008: Bulk operations — one event per item and a batch result derived at query time

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval. Batch derivation and namespacing were directed by the developer in Phase 1.5.
- **Date:** 2026-12-05 (revised 2026-12-05, Phase 1.5)

## Context

Bulk operations can partially succeed. Auditors need per-item detail and an
accurate overall result, including whether the batch is complete. Phase 1
stored a mutable summary row whose outcome enum had no "incomplete" state,
keyed batches by free-text IDs, and needed UPDATE privileges.

## Decision

- Every item — **successful or failed** — emits exactly one event with
  `batch.batchId` (**UUID**), `batch.sequence` (0-based) and
  `batch.total` (required, identical on every item). Aborted bulk
  operations emit FAILURE events for the remaining items.
- Per-event outcome stays binary.
- Batches are namespaced by the **trusted `producerId`** (ADR-0012); the
  database enforces unique `(producerId, batchId, sequence)`; `sequence <
  total` is a semantic rule. Violations are recorded rejections.
- The **batch result is derived at query time** from stored items and
  attributed rejections; there is no stored summary:
  `INTEGRITY_ERROR` (any inconsistency), `IN_PROGRESS` / `INCOMPLETE` (fewer
  items than declared; recent vs. stale), `COMPLETE` (all positions observed)
  with overall outcome `SUCCESS` / `PARTIAL` / `FAILURE`. The outcome is
  null unless complete.
- API: `GET /v1/producers/{producerId}/batches/{batchId}`.
- Monitoring: periodic gauges for incomplete and integrity-error batches.

## Consequences

- **Positive:** the result can never contradict the events; no counters,
  row locks or UPDATE privileges; a 2-of-150 batch is never `SUCCESS`;
  integrity problems are visible.
- **Negative:** one aggregate query per request (cheap with the
  `(producerId, batchId)` index at the expected volume); producers must know
  `total` up front; staleness threshold needs a value.

## Alternatives considered

- Stored summary row with upserted counters (Phase 1): rejected — mutable
  state, privilege conflict, contention, no incomplete state.
- One large batch event: rejected — unqueryable per item; size limits.
- Explicit producer completion message: not needed — the declared `total`
  determines completeness.
- `PARTIAL` per event: rejected.

## Phase 1.5 revision

Findings F-05, F-06, F-07, F-30, F-33; FR-10 reworded from "summary record"
to "accurate, retrievable batch result" (no evidence that a stored row is
required).
