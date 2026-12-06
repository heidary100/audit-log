# ADR-0004: REST API for querying audit data

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0005](0005-keycloak-authentication.md), [ADR-0008](0008-bulk-events-batch-summary.md), [api.md](../api.md), [openapi.v1.yaml](../schemas/openapi.v1.yaml) |

## Context and problem

Internal products must read stored audit events (FR-13), and per the
project brief the team's integration norm is REST. The question is how
consumers read data, including incremental consumption and batch results.

## Decision

Expose a **read-only, versioned REST API** (`/v1`):

- An event list with filters and two orderings: `occurredAt.desc` for
  search, and `receivedAt.asc` with a visibility horizon for incremental
  traversal. Cursors are opaque.
- A single-event fetch that returns a server envelope around the canonical
  event. The OpenAPI document references the event JSON Schema rather than
  copying it.
- A producer-scoped batch-result fetch.
- Unversioned operational endpoints for health and metrics.
- No ingestion over REST in the baseline. A REST ingestion endpoint is an
  open question (T4), not a decision.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| GraphQL | Rejected | More surface than current consumers require |
| Flat stored-event shape duplicating the event schema | Rejected in Phase 1.5 (owner-directed) | Drift risk |
| Direct database access for consumers | Rejected | Violates security boundaries and couples consumers to the schema |

## Rationale

REST plus OpenAPI matches the team norm. A read-only surface keeps the
append-only guarantee intact. The envelope keeps server-owned metadata out
of the producer contract, and the visibility horizon gives incremental
consumers gap-free traversal without a push mechanism.

## Consequences

- **Positive:** familiar to consumers; machine-readable contract; simple
  authorization model.
- **Negative:**
  - The pagination and filtering contract must be maintained.
  - Consumers get a search API, not a push feed. A feed endpoint could be
    added later without breaking changes.
  - The newest events appear in `receivedAt.asc` only after the visibility
    lag.

## Security and operational implications

- Every `/v1` request requires a Keycloak token and the audit-read role
  (ADR-0005). Without product-level scoping (O1), any role holder reads all
  products' data.
- `/metrics` and the health endpoints are unauthenticated. `/metrics` must
  be network-restricted by operations.
- Gap-free traversal depends on PostgreSQL `transaction_timeout` being lower
  than `INGEST_VISIBILITY_LAG_SECONDS` (R-09).

## Dependencies

ADR-0005 (authentication); ADR-0002 (PostgreSQL 17+); the event schema
(ADR-0007).

## Open questions

O1 (product-level scoping), O2 (auditing reads), O7 (Keycloak role names),
T3 (search over archived data), T4 (REST ingestion), rate-limit values.

## Revision history

- Phase 1.5: findings F-01, F-02, F-16, F-17, F-20, F-28
  ([Phase 1.5 report](../reviews/phase-1.5-resolution.md)).
- 2026-12-06: restructured. The "direct database access" alternative,
  previously misplaced under the revision section, moved to the
  alternatives table.
