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
- **Positive (bounded internal failures):** an unclassified internal exception
  is now settled with `basic.reject(requeue=true)` rather than the dependency
  pause, so the shared broker delivery limit and DLX/DLQ bound it; dependency
  and rejection-store pauses still use `basic.cancel` +
  `basic.nack(requeue=true)` and never consume that budget.
- **Positive (delayed retry and operator gate):** failed-delivery redelivery
  uses broker-side delayed retry (`failed`, 1000 ms, 30000 ms) configured by a
  single operator policy; startup verifies the effective policy read-only
  before the consumer runs.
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
  - Unexpected internal failures bypass the masked rejection store, so the
    restricted DLQ may hold raw bodies. At-least-once dead-lettering retains a
    message in the source until the target confirms. If the target rejects a
    transfer, the dead-letter worker retries automatically at
    `dead_letter_worker_publisher_confirm_timeout` (default 180000 ms; about
    179.3 s observed). The disposable harness configures 1000 ms, verifies the
    effective value with `rabbitmqctl eval`, and demonstrated the second
    transfer after capacity was freed without a broker/application restart or a
    manual re-drive. The latest independent run observed 11282 ms total settle
    window, and a post-fix rerun observed 9011/1296 ms; earlier runs observed
    9607/1800 ms, 7981/1413 ms, 9124/1629 ms and
    6350/399 ms (total / after-capacity). Across these observations the interval
    is roughly 6.3–11.3 s total and 0.4–1.9 s after capacity; 998 ms is a
    separate earlier restart observation. `{ok,1000}` is the authoritative
    configured timeout; all intervals include worker scheduling/stat detection
    and are not timeout measurements. The disposable test's total-window
    assertion is 30 s for scheduling/stat overhead; the post-capacity assertion
    stays 5 s.
    At-least-once may duplicate. An application restart is only an
    optional immediate-recovery operator action. A quorum `max-length` is a
    soft bound and can overshoot, so it is not a true rejecting fixture. The
    disposable harness uses a temporary host bind directory (a test-only
    fixture, not a production volume); a separate `docker restart` test
    preserved the pending transfer and both messages, and automatic recovery
    followed capacity release (998 ms separate earlier restart observation).
    T6 capacity, retention and
    access remain open; changing DLX/strategy/queue arguments while unconfirmed
    dead-letter messages exist requires an operator-safe procedure.
  - Runtime correctness now depends on the operator-only delayed-retry policy
    and the startup verification gate; a missing or mismatched policy blocks
    startup by design.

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
