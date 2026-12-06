# ADR-0002: PostgreSQL as system of record with Prisma ORM

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0006](0006-append-only-records.md), [ADR-0008](0008-bulk-events-batch-summary.md), [data-model.md](../data-model.md) |

## Context and problem

Audit events are append-heavy and queried by time range and filters. They
need strong durability and database-enforced constraints: unique event IDs,
uniqueness of batch positions, and JSON payloads. Per the project brief, the
team works with PostgreSQL and Prisma. The question is where and how events
are stored.

## Decision

Use **PostgreSQL** as the system of record for the hot window and **Prisma**
for schema, migrations and data access:

- The canonical validated, normalized, redacted event is stored whole as
  `jsonb`. Frequently filtered fields are typed projection columns written
  in the same `INSERT`.
- There are two append-only tables, `audit_events` and
  `ingestion_rejections`, and no mutable derived tables (no stored batch
  summaries; ADR-0008).
- Deduplication and batch-position uniqueness are database constraints.
- Three roles: `audit_migrator` (DDL, migrations), `audit_app`
  (`INSERT`/`SELECT`) and `audit_archiver` (future archival).
- Raw SQL migrations cover what Prisma cannot express: partial unique
  indexes, check constraints and grants.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| NoSQL store | Rejected | Weaker constraints; team alignment |
| Raw SQL or a query builder only | Rejected | Prisma is the team standard; raw SQL is used only where Prisma cannot express a construct |

## Rationale

ACID inserts make "acknowledge after commit" straightforward. Unique
constraints make idempotency a database property rather than an application
cache. `jsonb` keeps fields of future supported minor versions without
migrations.

**Evidence limitation:** no comparative evaluation of storage engines is
recorded. The choice follows the brief and the constraint requirements.

## Consequences

- **Positive:** idempotency and batch uniqueness are enforced by the
  database; migrations are reviewable; the canonical `event` survives
  minor-version additions.
- **Negative:**
  - Raw SQL migrations are needed alongside Prisma.
  - Prisma needs a separate migration connection URL.
  - Projections must be written from the same in-memory object to avoid
    divergence.
  - No partitioning in the MVP; it is revisited with archival.

## Security and operational implications

- Role separation underpins the append-only guarantee (ADR-0006). The
  application role must never hold DDL, `UPDATE` or `DELETE`.
- `receivedAt` comes from the database clock and is the lifecycle anchor
  (ADR-0009). The gap-free incremental API ordering relies on PostgreSQL
  `transaction_timeout`, which requires PostgreSQL 17 or newer
  ([api.md §4](../api.md#4-get-v1events)).
- After acknowledgement, durability depends on PostgreSQL backup and
  recovery, which is still undefined (T7).

## Dependencies

PostgreSQL 18.7 proposed (17+ required); Prisma ORM 7.x (T10).

## Open questions

- Whether further `event` fields need typed columns (for example `traceId`).
- Numeric settings including `transaction_timeout` (T9, R-09).
- Backup policy, RPO and RTO (T7, R-03).

## Revision history

- Phase 1.5: removed batch-summary upserts. Added the canonical `event` +
  projections, `ingestion_rejections`, the `(producerId, batchId, sequence)`
  uniqueness, and the migrator/app/archiver role split (findings F-07,
  F-19 in the [Phase 1.5 report](../reviews/phase-1.5-resolution.md)).
- 2026-12-06: restructured; security and operational implications added.
