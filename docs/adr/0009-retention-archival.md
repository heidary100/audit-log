# ADR-0009: Retention — 90-day hot window anchored on receipt time, with verified archival

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval. The receivedAt anchor was directed by the developer in Phase 1.5.
- **Date:** 2026-12-05 (revised 2026-12-05, Phase 1.5)

## Context

Events must stay quickly queryable for three months, then move to cheaper
storage; deletion must never destroy the only copy. Phase 1 anchored
retention on producer-supplied `occurredAt` in one document while calling
the anchor open in others.

## Decision

- **Hot window: 90 days from `receivedAt`** (database clock). `occurredAt`
  is producer-controlled and is used only for chronology and filtering.
- A batch's items are archived together, when its newest item is eligible.
- **Verified archival:** export with manifest → verify by read-back (counts,
  checksums) → only then delete from hot storage, under a separate archiver
  role; idempotent, batched, resumable.
- No query-time cut-off: the API serves whatever is still in hot storage.
- **Backups are not archives:** separate purpose, retention and deletion
  triggers; neither substitutes for the other.
- Archive target, legal retention, legal holds and backup retention are
  **open**. No archival implementation in the MVP.

## Consequences

- **Positive:** producers cannot influence deletion timing; late events need
  no grace rule; deletion is verification-first.
- **Negative:** archival pipeline remains future work; backup retention
  extends the life of deleted personal data until backups expire.

## Alternatives considered

- `occurredAt` anchor (+ grace period): rejected — untrusted input controls
  deletion.
- Indefinite hot storage; unverified deletion: rejected.

## Phase 1.5 revision

Findings F-08, F-27, F-29, F-38.
