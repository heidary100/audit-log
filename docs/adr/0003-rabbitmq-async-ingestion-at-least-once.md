# ADR-0003: RabbitMQ for asynchronous ingestion — at-least-once delivery, each eventId stored at most once

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval.
- **Date:** 2026-12-05 (revised 2026-12-05, Phase 1.5)

## Context

Producers must be able to emit events while the service or its database is
briefly unavailable, and accepted events must never be silently lost. The
team stack includes RabbitMQ.

## Decision

Ingest audit events asynchronously through RabbitMQ:

- durable topic exchange; **quorum** ingest queue; persistent messages;
  publisher confirms **and `mandatory`** (unroutable messages are otherwise
  discarded);
- manual acknowledgement **after** the transaction that stored the event or
  its rejection record has committed;
- guarantee wording: **at-least-once delivery; each `eventId` is stored at
  most once** (database unique constraint). Exactly-once is not claimed;
  "effectively-once" is not used;
- every delivery is classified as accepted, idempotent duplicate, permanent
  rejection, dependency outage, or transient message-level failure
  (docs/messaging.md §5);
- **permanent rejections are never retried**; they are recorded by the
  service in `ingestion_rejections` (masked payload or hash only) and
  acknowledged, so no raw payload is parked in a broker DLQ;
- **dependency outages pause consumption** (cancel consumer, `basic.nack`
  with requeue, no deliberate channel closure) instead of consuming
  per-message retry budgets;
- transient message-level failures get bounded in-process retries with
  backoff, then a `PROCESSING_FAILED` rejection;
- the quorum queue's delivery limit (default 20) with at-least-once
  dead-lettering to a restricted DLQ is a crash-loop safety net only;
- RabbitMQ ≥ 4.3 is proposed (from 4.3, `basic.nack` requeues do not count
  toward the delivery limit).

## Consequences

- **Positive:** buffering survives database outages; poison messages cannot
  block the queue; rejected messages are inspectable without leaking
  secrets; one clear dedupe model.
- **Negative:** duplicates must be tolerated; the consumer needs a circuit
  breaker and careful nack/reject semantics; loss before the broker is
  outside the guarantee (producer outbox, ADR-0012 / docs/messaging.md §8);
  broker-version-specific behaviour must be verified by integration tests.

## Alternatives considered

- Synchronous REST ingestion only: rejected — no buffering.
- Kafka: rejected for the initial version (ADR-0011).
- Exactly-once tooling: rejected — not achievable end-to-end; unnecessary
  with database-enforced idempotency.
- Broker-level retry/DLQ for all failures (Phase 1): rejected — dead-letters
  the backlog during database outages and stores raw payloads.

## Phase 1.5 revision

Findings F-04, F-10, F-12, F-21, F-25, F-26: outcome classes, pause
procedure, rejection store, conflict detection, `mandatory`, quorum
queue/delivery-limit semantics, terminology.
