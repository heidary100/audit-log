# Proposal: Bound Unexpected Internal Consumer Failures (M2/A2)

## Why

The ingestion consumer currently treats any unexpected exception from
`processor.process` as a dependency outage: it pauses, cancels and requeues the
delivery with `basic.nack(requeue=true)`. Since RabbitMQ 4.3, a requeueing
`nack` does **not** advance a quorum queue's delivery count, so a deterministic
internal exception is redelivered indefinitely, never reaches the existing
delivery limit or dead-letter queue, and head-of-line blocks the sequential
consumer.

This is an M2 reliability defect. The queue already has a delivery limit of 20,
a dead-letter exchange and a restricted DLQ; the missing piece is a correct
settlement for failures that are not dependency outages.

## What Changes

- Classify an unexpected exception from delivery processing as an **unexpected
  internal processing failure**, distinct from permanent rejection, dependency
  outage and enumerated transient transaction failure.
- On that class: do not acknowledge, do not pause or cancel the consumer, and
  settle with `basic.reject(requeue=true)` so the broker delivery count
  advances.
- Bound the class with the existing shared broker failed-delivery limit of 20;
  after the broker's limit condition the message follows the existing DLX to
  `audit.events.dlq`. The limit is shared with channel/connection failure and
  process-termination redeliveries and is not a dedicated internal-exception
  counter. The exact terminal delivery count is established by an isolated
  RabbitMQ 4.4.1 integration test, not inferred from the configured number.
- Prohibit `x-delivery-limit=-1` in configuration and effective-policy
  verification.
- Configure RabbitMQ quorum delayed retry with type `failed`, minimum
  `1000` ms and maximum `30000` ms. The contract is
  `min(minimum_delay * delivery_count, maximum_delay)`. Tests measure actual
  timings with tolerances and do not assert the documentation example's
  inconsistent fourth-retry value. `basic.reject` and process/channel failure
  redeliveries are delayed; dependency `nack(requeue=true)` returns are not
  delayed and do not advance the delivery count.
- Before applying delayed retry, enumerate every regular policy that matches
  `audit.events.ingest`, including its pattern, priority, apply-to and complete
  definition. If none matches, create one narrowly scoped managed policy. If
  exactly one operator-approved, narrowly scoped policy matches, preserve every
  existing key and add only the three delayed-retry keys. If multiple policies
  match, priority is ambiguous, ownership is unapproved or precedence
  conflicts, stop without modifying any policy. Never create a second matching
  policy assuming RabbitMQ will merge definitions.
- Install and verify the policy with a distinct operator-controlled one-shot or
  approved infrastructure-init process. RabbitMQ management credentials remain
  operator-only and are never provided to the API or consumer runtime; the
  ordinary producer/consumer AMQP accounts cannot manage policies. Existing
  broker application requires separate explicit owner authorization. Consumer
  startup verifies the effective policy through the operator-controlled gate
  without creating, updating or deleting it.
- Verify the regular policy RabbitMQ selected, its exact effective definition
  and that operator policies do not override delayed retry or invalidate the
  positive delivery limit of 20. Missing or mismatched policy fails
  readiness/configuration clearly.
- Keep an operator audit record of every policy apply or verification run with
  previous and resulting definitions, result, timestamp and any approval
  reference; never include credentials.
- Preserve dependency and rejection-store pause behavior:
  `basic.cancel` + `basic.nack(requeue=true)`, bounded probe, passive topology
  verification and resubscribe. Repeated pauses never dead-letter the backlog.
- Preserve permanent rejection behavior: masked rejection row committed first,
  then acknowledge; never send classified rejections to the DLQ.
- Preserve bounded transient transaction retry and `PROCESSING_FAILED`; do not
  write a misleading `PROCESSING_FAILED` row for unexpected internal failures.
- Harden settlement failure handling: if the channel is unavailable, do not
  ack, nack or reject; if `basic.reject` throws, do not ack and do not fall
  back to `basic.nack(requeue=true)` — close the channel/connection and let
  broker redelivery advance the count.
- Add the label-free `audit_ingest_internal_failures_total` counter, a
  sanitized structured failure event and a five-minute increase alert. No
  message body, SQL error, secret, token, unrestricted exception message or
  error-name label is recorded.
- Document that internal failures may place the original unredacted body in
  the restricted DLQ; no automatic replay or drain is added, existing
  retention/access decisions are unchanged, and sensitive real-application
  data remains unauthorized for a pilot until those decisions are reviewed.

**Not breaking:** the canonical event schema, OpenAPI contract, database
schema and existing accepted outcome behavior are unchanged. No new queue is
introduced. No exactly-once guarantee is claimed.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `audit-event-ingestion`: delivery-outcome taxonomy, unexpected
  internal-failure settlement, shared delivery-limit dead-lettering, delayed
  retry, regular-policy conflict safety, operator-only policy management
  authorization, effective-policy verification, policy audit records,
  observability and DLQ handling.

## Impact

**Application/configuration seams (implementation phase, not this proposal):**

- Consumer settlement path and channel-unavailable/reject-failure handling.
- AMQP consumer channel contract and amqplib adapter `reject` operation.
- Pure policy planner, operator-only `apply`/`verify` entrypoint, dedicated
  least-privilege policy-management account, startup verification gate and
  durable audit record.
- Effective-policy verification through the RabbitMQ management API, including
  regular-policy enumeration/merge and operator-policy safety checks.
- Safe logger, ingestion metrics registry and Prometheus alert rules.
- `.env.example` and operator documentation for the dedicated policy-management
  credential, ownership allowlist, approval reference, audit sink and
  delayed-retry values.
- Unit, property/integration and isolated broker acceptance tests.

**Not changed:** existing queue identity, messages or volume; existing DLX/DLQ
topology; database schema; producer contracts or OpenAPI; ADR statuses; T1, T5,
O1, O2, R-02, R-03; production readiness; L5 graceful shutdown; H1 CI
integration infrastructure; global circuit breaker; production DLQ
retention/TTL. No HMAC identifier storage is introduced. The canonical `docs/`
architecture and operator documentation **are updated by this change**;
`openspec/specs/` is synced only after owner acceptance and archive.

**Guarantee wording:** delivery remains at-least-once; each `eventId` and
stable rejection identity is stored at most once; duplicate redelivery is
absorbed idempotently. Producer-level fault isolation and post-commit
durability are not claimed.
