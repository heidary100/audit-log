# ADR-0011: No Redis or Kafka in the initial version

- **Status:** Proposed (architect working baseline; developer approval pending)
- **Date:** 2026-12-05

## Context

The service needs durable event ingestion and a query API. Adding
infrastructure beyond that increases operational cost without a current
need.

## Decision

The initial version uses **no Redis and no Kafka**:

- no cache layer — query load and data volume do not justify one;
- no Kafka — RabbitMQ already covers at-least-once ingestion at the
  projected load;
- no rate-limit storage beyond what the host/database can provide (to be
  revisited if rate limiting needs shared state).

## Consequences

- **Positive:** fewer moving parts; smaller local and production footprint;
  fewer credentials and failure modes.
- **Negative:** if load or feature needs grow (hot caches, replay-heavy
  event sourcing, multi-consumer fan-out), Redis/Kafka may be reconsidered
  in a future ADR.

## Alternatives considered

- Redis for caching hot queries: rejected for now — 90-day data fits
  indexed PostgreSQL queries at the stated load.
- Kafka instead of RabbitMQ: rejected for the initial version — team
  baseline specifies RabbitMQ; no Kafka expertise requirement identified.
