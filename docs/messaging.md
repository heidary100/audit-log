# RabbitMQ Topology and Delivery Semantics

> **Document status:** Proposed — authoritative for broker topology,
> delivery semantics, ingestion outcome classes, outage handling, producer
> responsibilities and metrics. Last revised 2026-12-06 (documentation
> review). **Nothing is configured; no broker has been started.**

The broker behaviour cited below comes from the RabbitMQ 4.4 documentation
(*Validated User-ID*, *Quorum Queues*, *Publishers*). It was last checked on
2026-12-06
([review record §5](reviews/documentation-review-2026-12-06.md#5-external-verification))
and must still be proven by integration tests against the pinned broker
version in Phase 4.

## 1. Role of RabbitMQ

- Producers publish audit events; the service consumes, validates, redacts
  and persists them.
- The queue **buffers** events while the service or its database is busy or
  unavailable. Preserving that buffer during outages is a design constraint
  (§6).
- RabbitMQ is not used for querying.

## 2. Delivery guarantee — exact wording

> **At-least-once delivery; each `eventId` is stored at most once.**

Duplicates are expected and absorbed by the database unique constraint on
`eventId`. Exactly-once delivery is **not** claimed anywhere, and the
ambiguous term "effectively-once" is not used. Loss before the broker (a
producer crash between its business commit and the publish) is outside this
guarantee (see §8).

The guarantee also ends **after** the commit. Once an event is committed and
acknowledged, the broker no longer holds it, so its durability is that of
PostgreSQL and its backup and recovery policy. A restore to an earlier point
in time loses acknowledged events from the gap, and redelivery cannot
recover them. Recovery objectives are **[OPEN]** (T7, R-03 in the
[decision register](decision-register.md)).

## 3. Proposed topology

```text
Producers ──publish (confirms, mandatory, user_id)──▶ exchange audit.events (topic, durable)
                                                        │ routing key audit.event.v1
                                                        ▼
                                  queue audit.events.ingest (quorum, durable)
                                  x-delivery-limit (default 20)
                                  dead-letter-strategy at-least-once, overflow reject-publish
                                                        │ only when the delivery limit is exceeded
                                                        ▼
                                  exchange audit.events.dlx ──▶ queue audit.events.dlq (quorum, restricted)
```

| Element | Value | Notes |
|---|---|---|
| Exchange | `audit.events` | Topic, durable |
| Routing key | `audit.event.v1` | One key per **major** schema version |
| Ingest queue | `audit.events.ingest` | **Quorum** queue: replicated, delivery-count tracking, poison-message limit (see [development.md §2](development.md) for dev group size `1` vs. production odd multi-node group size `3`) |
| Delivery limit | 20 (RabbitMQ 4.x default) | Safety net for crash loops, not the retry mechanism |
| Dead-lettering | `at-least-once` strategy | Requires `dead-letter-strategy = at-least-once`, `overflow = reject-publish`, a configured DLX (`audit.events.dlx`), and the `stream_queue` feature flag enabled (§3.1) |
| Queue length bound | `max-length` / `max-length-bytes` — **[OPEN]** sizing | Bounds queue growth and dead-letter retention; applies publisher backpressure under `reject-publish` (§3.1) |
| DLX / DLQ | `audit.events.dlx` / `audit.events.dlq` | Broker delivery-limit safety net only (§5.3), never the normal path for classified rejected payloads |
| Prefetch | small (e.g. 10) | Tuned during implementation |
| Broker version | **4.4.1 proposed** (≥ 4.3 required) | From 4.3, `basic.nack(requeue=true)` no longer counts toward the delivery limit (needed for §6); see [development.md §3](development.md) for the proposed pin and support-window note |

### 3.1 At-least-once dead-lettering requirements and queue capacity

Activating quorum-queue `at-least-once` dead-lettering on `audit.events.ingest`
requires all four of the following:

1. `dead-letter-strategy = at-least-once` (the quorum-queue default is
   `at-most-once`).
2. `overflow = reject-publish` (the default is `drop-head`; `at-least-once`
   dead-lettering does not work with `drop-head` and silently falls back to
   `at-most-once` even when no queue length limit is set).
3. A configured `dead-letter-exchange` (`audit.events.dlx`) routed to a
   durable target queue (`audit.events.dlq`), with publishers setting
   `deliveryMode = 2` (persistent) so dead-lettered messages survive broker
   restarts.
4. The `stream_queue` feature flag enabled on the RabbitMQ cluster if it is
   not already enabled. **Operational rule:** operators must verify the state
   of `stream_queue` on the target cluster before relying on `at-least-once`
   dead-lettering and must **never blindly toggle cluster feature flags**
   (enabling a RabbitMQ feature flag is an irreversible, cluster-wide change
   that requires an explicit operations check during provisioning or upgrades).

**Queue-length / byte-limit considerations and resource implications:**

- Under `at-least-once` dead-lettering, the source quorum queue retains
  dead-lettered messages until they are confirmed by `audit.events.dlq`. An
  internal dead-letter worker runs on the quorum queue leader node and holds
  unconfirmed dead-lettered message bodies in memory (up to its worker
  prefetch, 32 by default).
- Unconfirmed dead-lettered messages remain "live" in `audit.events.ingest`
  and count toward its `max-length` and `max-length-bytes` limits. If the DLX
  or DLQ is missing, unroutable, or full, dead-lettered messages accumulate in
  the source queue.
- Configuring `max-length` and/or `max-length-bytes` is required in production
  to cap memory and disk consumption. When the queue reaches its limit under
  `overflow = reject-publish`, RabbitMQ notifies publishing channels and
  issues negative publisher confirms (`basic.nack`) instead of dropping
  messages from the head of the queue. (Because channel notifications are
  asynchronous, a quorum queue may briefly overshoot the limit by the number
  of messages already in flight.)
- Concrete queue-capacity and byte-limit budgets (`max-length`,
  `max-length-bytes`, and queue-depth alert thresholds) are configurable
  owner/operations decisions (**[OPEN]** pending organizational peak-load and
  batch-size inputs, O6/T6) — never hardcoded in application code.

## 4. Message format

- **Body:** the versioned JSON event (`docs/schemas/event.v1.schema.json`).
- **Properties:** `deliveryMode = 2` (persistent),
  `contentType = application/json`, `messageId = eventId`, and **`user_id`
  = the producer's broker username** (validated by the broker; §7).
- **Headers:** `schemaVersion` and `eventId` may be repeated for operational
  debugging; the body is the source of truth.
- **Publisher confirms and `mandatory = true` are mandatory producer
  responsibilities.** Setting `mandatory = true` on `basic.publish` is
  necessary so the broker returns unroutable messages instead of silently
  discarding them, but **merely setting the flag is not sufficient**: every
  producer must register both a returned-message listener (`basic.return`)
  and a publisher-confirm listener (`basic.ack` / `basic.nack`), treat any
  returned message, negative confirm (including `reject-publish` queue-full
  backpressure), or confirm timeout as a publish failure, alert, and retry
  (or hold in its outbox) with the **same `eventId`** (§8).

## 5. Ingestion outcomes

Every delivery ends in exactly one of these outcomes:

| # | Class | Examples | Action |
|---|---|---|---|
| 1 | **Accepted** | valid, new `eventId` | insert, commit, ack |
| 2 | **Idempotent duplicate** | same `eventId`, same producer, same content hash | ack, `duplicate` metric |
| 3 | **Permanent rejection** | oversize, malformed JSON, too deep, missing/unknown producer identity, unsupported version, schema violation, sequence ≥ total, product not authorized, conflicting `eventId` reuse, duplicate batch sequence | write an `ingestion_rejections` row (after mandatory recursive deny-list masking for parseable payloads, or safe metadata + SHA-256 hash only for unparseable/oversized/too-deep payloads), commit, **then** ack. **Never retried.** If the rejection record cannot be durably persisted, do **not** ack — treat as class 4 (§5.2, §6). |
| 4 | **Dependency or storage unavailable** | PostgreSQL down, connection refused, pool timeout, failover, or rejection-store capacity/budget exhausted | **pause consumption** (§6). Never acknowledge an unstored event or rejection; never consume delivery budget deliberately |
| 5 | **Transient message-level failure** | serialization failure, deadlock, statement timeout on this message while the database is healthy | bounded in-process retries with backoff (proposed 3 attempts: ~0.2 s, 1 s, 5 s); if still failing → rejection `PROCESSING_FAILED` (after recursive deny-list masking), commit, then ack |

### 5.1 Classification order

Producer identity (broker-validated `user_id` → registry) → body size →
JSON parse with depth limit → `schemaVersion` supported → schema → semantic
rules → product/environment authorization → normalize + redact + hash →
transactional insert (§5 of [data-model.md](data-model.md)).

### 5.2 Why rejections are not dead-lettered by the broker (and backpressure rules)

A broker DLQ would hold the **raw** body — before redaction — and cannot be
queried, attributed to a batch, or redacted in place. The service therefore
records classified rejections itself in `ingestion_rejections`:

- **Parseable JSON payloads** undergo mandatory recursive deny-list key
  masking across the entire parsed JSON structure before persistence (every
  key matching the redaction deny-list at any nesting depth is replaced with
  `"[REDACTED]"`).
- **Unparseable, oversized, or too-deep bodies** never retain raw request
  bytes: only safe transport/classification metadata, byte size (`bodySize`),
  and the permitted SHA-256 digest (`bodySha256`) are persisted, with
  `redactedPayload = null`.
- **No acknowledgement without durable persistence:** the RabbitMQ message is
  acknowledged **only after** the transaction writing the `ingestion_rejections`
  row commits. If the rejection store cannot durably accept the row (database
  unreachable, disk full, or a configured hard rejection-storage budget
  reached; see [security.md §4.1](security.md)), the consumer **must not
  acknowledge** and **must not discard** the message. Instead, it enters the
  §6 pause procedure (`basic.cancel` + `basic.nack(requeue=true)`), leaving
  the message safely buffered in `audit.events.ingest` until storage recovers
  or operators intervene.

### 5.3 The broker DLQ is a safety net

`audit.events.dlq` receives only messages whose delivery limit was exceeded —
typically messages that crash the consumer before it can classify them. These
**may contain raw, unredacted payloads**: access is restricted to the
operations role, every arrival raises an alert, and operators drain it with a
tool that runs the normal classification path (deferred). DLQ message TTL is
**[OPEN]** (a TTL would discard audit evidence).

## 6. Dependency outages — pause, do not dead-letter

A database outage must not convert the backlog into dead letters. Per the
RabbitMQ quorum-queue documentation, *client crash / connection loss* and
channel termination with pending messages **increment** the delivery count;
from 4.3 `basic.nack` with requeue does **not**; `basic.reject` does. The
pause procedure is therefore:

1. On a dependency-unavailable error, open a circuit breaker and
   `basic.cancel` the consumer (no new deliveries).
2. Return in-flight messages with `basic.nack(requeue=true)` — never
   `basic.reject`, and never by deliberately closing the channel or
   connection while holding unacknowledged messages.
3. Probe the database with exponential backoff (cap ~30 s).
4. When healthy, re-subscribe and close the breaker.
5. Expose `audit_ingest_paused` (gauge) and outage counters; alert on
   sustained pause.

Unavoidable connection losses still count toward the limit. The default of
20 provides headroom, and anything that reaches the DLQ is alerted (§5.3).

**`nack` with requeue is reserved for this pause path.** Since RabbitMQ 4.3,
a message requeued with `basic.nack` does not count toward the delivery
limit, and the RabbitMQ documentation warns that such messages "can be
redelivered indefinitely". The consumer must therefore never use
`basic.nack(requeue=true)` for a message-level error. Message-level failures
end as a recorded rejection (§5, classes 3 and 5), and genuine crash loops
reach the delivery limit through connection loss.

## 7. Producer identity at the broker

The service must know **which authenticated broker identity** published each
message, independently of the body's `source.product` claim. Candidate
mechanism ([ADR-0012](adr/0012-trusted-producer-identity.md)):

- **Validated `user_id`:** RabbitMQ validates the `user_id` property *if it
  is set* — it must equal the connection's authenticated username. If it is
  not set, no validation happens and no identity is available. Therefore the
  service **rejects messages without `user_id`** (`MISSING_PRODUCER_IDENTITY`),
  and no producer account may carry the `impersonator` tag (which allows
  forging; no user has it by default, and `administrator` does not grant it).
- **Federation `trust-user-id` caveat:** the RabbitMQ federation plugin clears
  `user_id` on messages received from an upstream broker by default; however,
  if `trust-user-id` is enabled on an upstream link, the downstream broker
  passes `user_id` through without local re-validation, making the upstream
  broker an additional trust boundary. **Federation is not part of the MVP**
  and must not be enabled unless explicitly approved with an upstream trust
  and account-isolation review.
- **Alternative:** topic authorization restricting each producer account to
  its own routing-key suffix (e.g. `audit.event.v1.<producer>`), with the
  service deriving identity from the routing key. Choosing this changes the
  topology in §3: the ingest queue binding would have to match the suffixed
  keys (for example `audit.event.v1.*`) instead of the single key
  `audit.event.v1`.

The service maps the broker identity to a `producerId` and its allowed
`source.product` / `source.environment` values through a producer registry
(configuration). Which mechanism is used, and the broker account setup, are
**[OPEN] operations decisions**; the guarantee must be proven by an
integration test (forged `user_id` refused by the broker) before production
use.

## 8. Producer responsibilities

- Publish to `audit.events` with routing key `audit.event.v1`, persistent
  delivery (`deliveryMode = 2`), publisher confirms enabled,
  `mandatory = true`, and `user_id` set.
- **Handle confirms and returns explicitly:** setting `mandatory = true` is
  a producer responsibility, and merely setting the flag does nothing unless
  the producer also handles returned messages. Producers must register both
  confirm (`basic.ack` / `basic.nack`) and return (`basic.return`) handlers.
  Every negative confirm (including broker backpressure when
  `audit.events.ingest` reaches its `max-length` / `max-length-bytes` limit
  under `reject-publish`), every returned unroutable message, and every
  confirm timeout must be treated as a publish failure, surfaced to monitoring,
  and retried with the **same** `eventId` — never silently dropped.
- Emit one event per batch item, successful or failed (see
  [event-contract.md §6](event-contract.md)).
- **Atomicity:** publishing after the business transaction commits loses the
  audit event if the producer crashes in between. The **Transactional
  Outbox** pattern (write the event in the business transaction; relay it to
  RabbitMQ afterwards) closes this gap and is **recommended for production**.
  Whether it is **mandatory** for every producer is an **[OPEN]
  organizational question**. Failure events must be published outside the
  rolled-back business transaction.
- Sanitize payloads; respect size and depth limits.

## 9. Metrics (Grafana integration)

Service (Prometheus exposition at `/metrics`):

- `audit_ingest_messages_total{result=accepted|duplicate|rejected}`
- `audit_ingest_rejections_total{reason}` — alert on `CONFLICTING_EVENT_ID`,
  `PRODUCT_NOT_AUTHORIZED`, `MISSING_PRODUCER_IDENTITY`, `UNKNOWN_PRODUCER`,
  and sustained spikes in any rejection reason
- `audit_rejection_store_rows` / `audit_rejection_store_budget_ratio` (gauges
  tracking active `ingestion_rejections` volume against configurable storage
  and rate budgets; alert before the hard budget triggers a consumer pause)
- `audit_ingest_paused` (gauge), `audit_ingest_dependency_outages_total`
- `audit_ingest_processing_seconds` (histogram)
- `audit_event_receipt_lag_seconds` (histogram of `receivedAt − occurredAt`;
  surfaces producer clock skew without rejecting events)
- `audit_redactions_total`
- `audit_batches_incomplete`, `audit_batches_integrity_error` (gauges, from a
  periodic read-only job over recent batches)
- query latency and status-code metrics for the REST API

Broker (RabbitMQ's built-in Prometheus endpoint, not the service): queue
depth, queue byte size vs. `max-length-bytes`, unacknowledged count,
publish/deliver/return/nack rates, DLQ depth.

Label values are bounded (reasons, results, registered producers only).

## 10. Throughput note

1,000–2,000 *requests*/hour (about 0.3–0.6 requests per second) is the
stated average ([requirements.md A2](requirements.md#1-baseline-premises)).
Bulk operations multiply events per request, and the peak rate and maximum
batch size are **[OPEN]** (O6). Until O6 is answered, no capacity claim is
made. Queue bounds (`max-length`, `max-length-bytes`), prefetch and database
sizing are set from those inputs. The design emphasis is correctness.

## 11. Open questions

Tracked in the [decision register](decision-register.md):

- T1: producer identity mechanism and broker account setup (§7); operations.
- O4: one broker with vhosts or per-environment brokers; whether production
  and staging share a deployment.
- T6: `max-length` / `max-length-bytes` sizing; DLQ TTL; DLQ access policy.
- O5: whether a Transactional Outbox is mandatory for producers.
- R-02: whether rejection-store exhaustion should pause ingestion for all
  producers ([security.md §4.1](security.md#41-rejection-store-resource-protection-and-backpressure)).
