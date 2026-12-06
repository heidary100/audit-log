# ADR-0001: NestJS modular monolith

- **Status:** Proposed (architect working baseline; developer approval pending). Wording revised in Phase 1.5; decision unchanged.
- **Date:** 2026-12-05

## Context

The service must ingest audit events, persist them, and serve them through a
REST API at a modest load (~1,000–2,000 requests/hour on average; bulk
requests multiply events, peak and batch size are open). The team
standardizes on Node.js / NestJS.

## Decision

Build the service as a **single NestJS application organized as a modular
monolith**: one deployable that owns ingestion, persistence, query,
observability, and retention concerns as modules.

## Consequences

- **Positive:** one build and deploy unit; modules keep boundaries clean
  without operational complexity; simple local development; matches team
  stack.
- **Negative:** modules must stay disciplined; a future split into separate
  services remains possible but is not pre-built.

## Alternatives considered

- Microservices split (ingestion service + query service): rejected — more
  operational overhead than the load justifies.
- Multiple NestJS apps in a monorepo: rejected — adds packaging complexity
  without current benefit.

## Phase 1.5 revision

Load wording corrected from events/hour to requests/hour (finding F-18);
the decision itself is unchanged.
