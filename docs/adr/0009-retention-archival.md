# ADR-0009: Retention — 90-day hot window anchored on receipt time, with verified archival

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval. The `receivedAt` anchor was **owner-directed** in Phase 1.5; this is not an approval. |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [retention.md](../retention.md), [ADR-0006](0006-append-only-records.md), [data-model.md §6](../data-model.md#6-database-roles) |

## Context and problem

Events must stay quickly queryable for three months and then move to cheaper
storage (confirmed requirement A6). Deletion must never destroy the only
copy. Phase 1 anchored retention on the producer-supplied `occurredAt` in
one document while calling the anchor open in others.

## Decision

- **Hot window: 90 days from `receivedAt`** (database clock). `occurredAt`
  is producer-controlled and is used only for chronology and filtering.
- A batch's items are archived together, when its newest item is eligible.
- **Verified archival:** export with a manifest, then verify by read-back
  (counts, checksums), and only then delete from hot storage, under a
  separate archiver role. The job is idempotent, batched and resumable.
- No query-time cut-off: the API serves whatever is still in hot storage.
- **Backups are not archives.** They have separate purposes, retention and
  deletion triggers, and neither substitutes for the other.
- Archive target, legal retention, legal holds and backup retention are
  **open**. There is no archival implementation in the MVP.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| `occurredAt` anchor plus a grace period | Rejected | Untrusted input controls deletion |
| Indefinite hot storage | Rejected | — |
| Unverified deletion | Rejected | — |

## Rationale

A server-assigned anchor makes deletion timing independent of producer
input, and late events need no special rule. Verification before deletion
ensures the archive is a real copy before the hot copy disappears.

## Consequences

- **Positive:** producers cannot influence deletion timing; late events
  need no grace rule; deletion happens only after verification.
- **Negative:** the archival pipeline remains future work. Backup retention
  extends the life of deleted personal data until the backups expire.

## Security and operational implications

- Archived data keeps the protection level of hot data. IP addresses, user
  agents and actor identifiers are archived and deleted under the same
  policy.
- Hot deletion must honour legal holds once they are defined (O3).
- Rejections attributed to a batch are not yet covered by the
  batch-together rule (R-04).
- Disaster recovery is outside this ADR, but recovery objectives are
  undefined (T7, R-03).

## Dependencies

ADR-0006 (`audit_archiver` is the only role with `DELETE`); ADR-0002
(`receivedAt` from the database clock).

## Open questions

O3 (legal retention, holds, data-subject obligations), T3 (archive target
and searchability), T7 (backup policy, RPO, RTO), R-04.

## Revision history

- Phase 1.5: findings F-08, F-27, F-29 and F-37.
- 2026-12-06: restructured; security and operational implications made
  explicit. The finding reference corrected from F-38 (contract looseness)
  to F-37 (batch split across hot storage and archive), per the Phase 1.5
  report.
