# ADR-0004: REST API for querying audit data

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval.
- **Date:** 2026-12-05

## Context

Internal products must read stored audit events. The team's integration norm
is REST.

## Decision

Expose a **read-only, versioned REST API** (`/v1`) for querying events and
derived batch results: list with filters, two orderings (`occurredAt.desc`
for search, `receivedAt.asc` with a visibility horizon for incremental
traversal) and opaque cursors; single-event fetch returning a server
envelope around the canonical event (OpenAPI references the event JSON
Schema rather than copying it); producer-scoped batch-result fetch. Health
and metrics endpoints are unversioned operational endpoints. Ingestion is not exposed
over REST in the baseline (a REST ingestion endpoint remains an open
question, not a decision).

## Consequences

- **Positive:** familiar to consumers; OpenAPI contract; simple
  authorization model; read-only surface keeps append-only guarantees
  intact.
- **Negative:** pagination and filtering contract must be maintained;
  consumers get a search API, not a push feed (a feed endpoint can be added
  later without breaking changes).

## Alternatives considered

- GraphQL: rejected — more surface than current consumers require.
- Flat stored-event shape duplicating the event schema: rejected in
  Phase 1.5 (developer-directed) — drift risk.

## Phase 1.5 revision

Findings F-01, F-02, F-16, F-17, F-20, F-28 (docs/reviews/phase-1.5-resolution.md).
- Direct database access for consumers: rejected — violates security
  boundaries and couples consumers to the schema.
