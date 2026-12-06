# ADR-0006: Append-only audit records

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0002](0002-postgresql-prisma-data-layer.md), [ADR-0008](0008-bulk-events-batch-summary.md), [ADR-0009](0009-retention-archival.md), [security.md §3](../security.md#3-append-only-storage-and-database-roles) |

## Context and problem

Audit data must be trustworthy. Once recorded, application interfaces must
not be able to change or remove it (A5, NFR-06). The question is how this is
enforced, not merely promised.

## Decision

- The application database role has **`INSERT` and `SELECT` only** on
  `audit_events` and `ingestion_rejections`: no `UPDATE`, `DELETE` or DDL.
- There are **no mutable derived tables** in the service schema; batch
  results are computed at query time (ADR-0008).
- Migrations run under a separate migrator role.
- The API exposes no mutation endpoints.
- Removal from hot storage happens only through the verified archival job,
  under a separate archiver role (ADR-0009).

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Soft-delete flags | Rejected | — (no further reason recorded) |
| Mutable summary table with a narrow `UPDATE` grant | Rejected in Phase 1.5 | Contradicted this ADR; unnecessary at the expected volume |
| Hash-chained tamper evidence | Deferred | — |

## Rationale

Privileges enforced by the database hold even if application code is wrong.
Removing every mutable table removes every exception to the rule.

## Consequences

- **Positive:** a strong integrity story; no privilege exceptions for
  counters or summaries.
- **Negative:** corrections are impossible by design. If they are ever
  required, they must be modelled as new compensating records, which are
  not designed. Rejection rows are permanent within retention, so a
  reprocessed item still counts as a batch integrity issue (ADR-0008).

## Security and operational implications

- Append-only protects against the application, not against a database
  superuser, the migrator role, the archiver role or backup tampering.
  Tamper evidence is deferred.
- The archiver role holds `DELETE`. Its credentials must be confined to the
  archival job.

## Dependencies

ADR-0002 (role split); ADR-0009 (archiver).

## Open questions

Whether tamper evidence (hash chaining or signatures) is required for
production: not yet raised as an organizational requirement.

## Revision history

- Phase 1.5: finding F-07 (Phase 1 required `UPDATE` on batch summaries
  while stating "INSERT/SELECT only") and F-19 (migration role).
- 2026-12-06: restructured; the limits of the guarantee made explicit.
