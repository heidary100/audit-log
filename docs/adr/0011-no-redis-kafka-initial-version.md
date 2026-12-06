# ADR-0011: No Redis or Kafka in the initial version

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval. It records a constraint given in the project brief (requirement A9). |
| **Dates** | Proposed 2026-12-05 (Phase 1); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0003](0003-rabbitmq-async-ingestion-at-least-once.md), [requirements.md A9](../requirements.md#1-baseline-premises) |

## Context and problem

The service needs durable event ingestion and a query API. Extra
infrastructure increases operational cost, credentials and failure modes
unless there is a current need for it.

## Decision

The initial version uses **no Redis and no Kafka**:

- no cache layer, because query load and data volume do not justify one;
- no Kafka, because RabbitMQ already covers at-least-once ingestion at the
  projected load;
- no rate-limit storage beyond what the host or database can provide, to be
  revisited if rate limiting needs shared state.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Redis for caching hot queries | Rejected for now | 90 days of data fit indexed PostgreSQL queries at the stated load |
| Kafka instead of RabbitMQ | Rejected for the initial version | The team baseline specifies RabbitMQ; no Kafka requirement identified |

## Rationale

Fewer components means fewer credentials, failure modes and operational
procedures.

**Evidence limitation:** "fits at the stated load" is a judgement. No
capacity measurement exists, and peak load and batch size are open (O6).

## Consequences

- **Positive:** fewer moving parts; smaller local and production footprint.
- **Negative:** if load or feature needs grow (hot caches, replay-heavy
  consumption, multi-consumer fan-out), Redis or Kafka may be reconsidered
  in a future ADR.

## Security and operational implications

- No additional data store holds audit data, so there is no extra
  retention, encryption or access-control surface.
- Rate limiting (`429`) without shared state is per instance only.

## Dependencies

O6 (capacity inputs) for revisiting the decision.

## Open questions

Rate-limit values and whether they need state shared across instances.

## Revision history

- Phase 1.5: unchanged.
- 2026-12-06: restructured; the evidence limitation made explicit.
