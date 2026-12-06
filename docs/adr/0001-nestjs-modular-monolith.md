# ADR-0001: NestJS modular monolith

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval |
| **Dates** | Proposed 2026-12-05 (Phase 1); wording revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0002](0002-postgresql-prisma-data-layer.md), [ADR-0003](0003-rabbitmq-async-ingestion-at-least-once.md), [ADR-0004](0004-rest-query-api.md), [architecture.md](../architecture.md) |

## Context and problem

The service must ingest audit events, persist them, and serve them through a
REST API. The reported load is modest: about 1,000–2,000 requests per hour on
average. Bulk requests multiply events, and the peak rate and batch size are
open (O6). Per the project brief, the team works with Node.js and NestJS.
The question is how to structure and deploy the service.

## Decision

Build the service as a **single NestJS application organized as a modular
monolith**: one deployable that owns ingestion, persistence, query,
observability and (later) retention as modules. Modules access each other
only through exported services. There is no microservice split.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Microservices (separate ingestion and query services) | Rejected | More operational overhead than the load justifies |
| Multiple NestJS apps in a monorepo | Rejected | Packaging complexity without current benefit |

## Rationale

At the stated load, one process can serve both paths. Module boundaries
preserve a later split without paying its cost now.

**Evidence limitation:** no comparative evaluation (cost, team capacity,
scaling tests) is recorded in the repository. The choice follows the
brief's architectural direction and the load figure, and peak load is
unknown.

## Consequences

- **Positive:** one build and deploy unit; simple local development; module
  boundaries without distributed-system complexity; matches the team stack.
- **Negative:**
  - Module discipline must be enforced by review.
  - Ingestion and query share one process, connection pool and database,
    so heavy queries can contend with ingestion and the two paths cannot be
    scaled independently.
  - A future split is possible but not pre-built.

## Security and operational implications

- The ingestion consumer and the query API run under the same database role
  (`audit_app`, `INSERT`/`SELECT`). This works because the role is already
  append-only, but the two paths cannot have different privileges.
- Readiness reflects the query API (PostgreSQL only). Consumer state is
  exposed through metrics, not health ([api.md §2](../api.md#2-endpoints)).

## Dependencies

NestJS 12.x on Node.js 24 (T10, proposed); ADR-0002 (shared database).

## Open questions

- Peak load and batch size (O6) could change whether separate scaling of
  ingestion and query is needed.
- Deployment topology and instance count (O4).

## Revision history

- Phase 1.5: load wording corrected from events/hour to requests/hour
  (finding F-18). The decision itself was unchanged.
- 2026-12-06: restructured; the evidence limitation, shared-resource
  consequences and dependencies were made explicit.
