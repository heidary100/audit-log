# ADR-0002: PostgreSQL as system of record with Prisma ORM

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval.
- **Date:** 2026-12-05 (revised 2026-12-05, Phase 1.5)

## Context

Audit events are append-heavy, queried by time range and filters, and need
strong durability and constraints (unique event IDs, batch-position
uniqueness, JSON payloads). The team standardizes on PostgreSQL and Prisma.

## Decision

Use **PostgreSQL** as the system of record for the hot window and **Prisma**
for schema, migrations and data access.

- The canonical validated, normalized, redacted event is stored whole as
  `jsonb`; frequently filtered fields are typed projection columns written in
  the same insert.
- Two append-only tables: `audit_events` and `ingestion_rejections`. No
  mutable derived tables (no stored batch summaries — ADR-0008).
- Deduplication and batch-position uniqueness are database constraints.
- Separate roles: `audit_migrator` (DDL, migrations), `audit_app`
  (INSERT/SELECT), `audit_archiver` (future archival).

## Consequences

- **Positive:** ACID inserts make "ack after commit" straightforward; unique
  constraints enforce idempotency; `jsonb` keeps fields of future supported
  minor versions without migrations; Prisma migrations stay reviewable.
- **Negative:** Prisma cannot express partitioning, partial unique indexes
  with all options, or role grants natively — raw SQL migrations will be
  needed for these; Prisma needs a separate migration connection URL.

## Alternatives considered

- NoSQL store: rejected — weaker constraints; team alignment.
- Raw SQL / query builder only: rejected — Prisma is the team standard;
  raw SQL is used where Prisma cannot express a construct.

## Phase 1.5 revision

- Removed "batch summary upserts" (ADR-0008 now derives batch results).
- Added canonical `event` jsonb + projections, `ingestion_rejections`,
  database-enforced `(producerId, batchId, sequence)` uniqueness, and the
  migrator/app/archiver role split (findings F-07, F-19 in
  docs/reviews/phase-1.5-resolution.md).
