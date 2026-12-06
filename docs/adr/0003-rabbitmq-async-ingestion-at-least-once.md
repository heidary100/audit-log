# ADR-0003: RabbitMQ for asynchronous ingestion — at-least-once delivery, each eventId stored at most once

| | |
|---|---|
| **Status** | Proposed — awaiting technical-team review and owner approval |
| **Dates** | Proposed 2026-12-05 (Phase 1); revised 2026-12-05 (Phase 1.5); restructured 2026-12-06 (documentation review, decision unchanged) |
| **Related** | [ADR-0011](0011-no-redis-kafka-initial-version.md), [ADR-0012](0012-trusted-producer-identity.md), [messaging.md](../messaging.md), [data-model.md §5](../data-model.md#5-insert-flow-per-message-after-validation-and-redaction) |

## Context and problem

Producers must be able to emit events while the service or its database is
briefly unavailable, and accepted events must never be silently lost.
Asynchronous ingestion is a confirmed requirement (FR-01), and per the
project brief the team stack includes RabbitMQ. The question is how
delivery, retries, rejections and outages are handled.

## Decision

Ingest audit events asynchronously through RabbitMQ:

- A durable topic exchange, a **quorum** ingest queue and persistent
  messages. Producers use publisher confirms **and `mandatory`**, because
  unroutable messages are otherwise discarded.
- Manual acknowledgement **after** the transaction that stored the event or
  its rejection record has committed.
- Guarantee wording: **at-least-once delivery; each `eventId` is stored at
  most once**, enforced by a database unique constraint. Exactly-once is not
  claimed and "effectively-once" is not used.
- Every delivery is classified into one of five outcomes: accepted,
  idempotent duplicate, permanent rejection, dependency outage, or transient
  message-level failure ([messaging.md §5](../messaging.md#5-ingestion-outcomes)).
- **Permanent rejections are never retried.** The service records them in
  `ingestion_rejections` (masked payload or hash only) and acknowledges
  them, so no classified raw payload is parked in a broker DLQ.
- **Dependency outages pause consumption** (cancel the consumer, then
  `basic.nack` with requeue, with no deliberate channel closure) instead of
  consuming per-message retry budgets.
- Transient message-level failures get bounded in-process retries with
  backoff, then a `PROCESSING_FAILED` rejection.
- The quorum queue's delivery limit (default 20), with at-least-once
  dead-lettering to a restricted DLQ, is a crash-loop safety net only.
- RabbitMQ 4.3 or newer is proposed, because from 4.3 `basic.nack` requeues
  do not count toward the delivery limit.

## Alternatives considered

| Option | Outcome | Reason recorded |
|---|---|---|
| Synchronous REST ingestion only | Rejected | No buffering |
| Kafka | Rejected for the initial version | ADR-0011 |
| Exactly-once tooling | Rejected | Not achievable end to end; unnecessary with database-enforced idempotency |
| Broker-level retry and DLQ for all failures (Phase 1) | Rejected | Dead-letters the backlog during database outages and stores raw payloads |

## Rationale

The broker decouples producers from service and database availability.
Idempotency moves to the database, so duplicates are harmless. Separating
permanent rejections (stored masked, then acknowledged) from outages
(paused, buffered) prevents both secret leakage into the DLQ and loss of the
backlog during outages.

## Consequences

- **Positive:** buffering survives database outages; poison messages cannot
  block the queue; rejected messages can be inspected without leaking
  secrets; one clear deduplication model.
- **Negative:**
  - Duplicates must be tolerated.
  - The consumer needs a circuit breaker and exact `nack`/`reject`
    semantics.
  - Behaviour is tied to a broker version and must be proven by integration
    tests.
  - Loss before the broker (a producer crash between business commit and
    publish) is outside the guarantee. A Transactional Outbox closes it
    ([messaging.md §8](../messaging.md#8-producer-responsibilities)), and
    whether it is mandatory is O5.

## Security and operational implications

- The safety-net DLQ may hold raw, unredacted bodies. Access is restricted,
  every arrival alerts, and the TTL is open (T6).
- `nack` with requeue is reserved for the pause path. Since RabbitMQ 4.3,
  messages requeued that way never reach the delivery limit
  ([messaging.md §6](../messaging.md#6-dependency-outages--pause-do-not-dead-letter)).
- `max-length` / `max-length-bytes` with `reject-publish` turns a long
  outage into producer-visible backpressure. Producers must hold and retry.
- If the rejection store cannot write (outage, disk, budget), ingestion
  pauses for **all** producers. The blast radius is an open question
  (R-02).
- After commit and acknowledgement, durability depends on PostgreSQL
  recovery (T7, R-03).

## Dependencies

RabbitMQ 4.4.1 proposed (4.3+ required); ADR-0002 (unique constraints);
ADR-0012 (producer identity); producers implementing confirm and return
handling.

## Open questions

- O5 (outbox mandate), O6 (peak load and batch size), T6 (queue bounds, DLQ
  TTL and access, rejection budgets), R-02 (blast radius of a global pause).

## Revision history

- Phase 1.5: findings F-04, F-10, F-12, F-21, F-25, F-26. Added the outcome
  classes, pause procedure, rejection store, conflict detection,
  `mandatory`, quorum-queue and delivery-limit semantics, and terminology.
- 2026-12-06: restructured; the outbox cross-reference corrected (it
  previously cited ADR-0012); security and operational implications added.
