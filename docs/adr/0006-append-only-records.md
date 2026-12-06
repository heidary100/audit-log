# ADR-0006: Append-only audit records

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval.
- **Date:** 2026-12-05 (revised 2026-12-05, Phase 1.5)

## Context

Audit data must be trustworthy: once recorded, application interfaces must
not be able to change or remove it.

## Decision

- The application database role has **INSERT and SELECT only** on
  `audit_events` and `ingestion_rejections` — no UPDATE, DELETE or DDL.
- There are **no mutable derived tables** in the service schema; batch
  results are computed at query time (ADR-0008).
- Migrations run under a separate migrator role.
- The API exposes no mutation endpoints.
- Removal from hot storage happens only through the verified archival job
  under a separate archiver role (ADR-0009).

## Consequences

- **Positive:** strong integrity story; no privilege exceptions needed for
  counters or summaries.
- **Negative:** corrections are impossible by design and, if ever required,
  must be modeled as new compensating records (not designed).

## Alternatives considered

- Soft-delete flags: rejected.
- A mutable summary table with a narrow UPDATE grant: rejected in Phase 1.5
  — it contradicted this ADR and is unnecessary at the expected volume.
- Hash-chained tamper evidence: deferred.

## Phase 1.5 revision

Finding F-07 (Phase 1 required UPDATE on batch summaries while stating
"INSERT/SELECT only") and F-19 (migration role).
