# Design: Bounded Internal Consumer Failures

## Context

See `proposal.md` for motivation. This design starts from the accepted M1–M4
baseline at `f40570a3bd46aa25b8dfb1bb415c94ee80860148` on
`master`.

Current ingestion behavior:

- `MessageProcessor.process` classifies validation, identity and persistence
  outcomes. It does not catch unexpected exceptions; only a `finally` records
  processing time.
- `IngestionConsumer.enqueue` installs one promise-chain `catch` for every
  delivery. Any thrown error reaches that catch, which calls `pause(cause)`.
- `pause()` cancels the consumer and returns in-flight deliveries with
  `basic.nack(requeue=true)`. It is the documented dependency-outage path and
  intentionally does not consume the delivery budget.
- `pause()` casts `this.channel` and `this.consumerTag`; a connection-loss race
  can throw before settlement.
- `handleDelivery` casts `this.channel` for `ack`. If `ack` throws, the chain
  catch treats it as a dependency pause.
- The consumer does not read or enforce the broker delivery limit. It only
  records `x-delivery-count` as an observability histogram; the adapter
  defaults a missing header to `1`.

Broker topology already exists:

| Property | Value |
|---|---|
| RabbitMQ | `4.4.1-management` (Compose) |
| Queue | `audit.events.ingest`, quorum, durable |
| Delivery limit | `x-delivery-limit=20` |
| Dead-lettering | `audit.events.dlx` → `audit.events.dlq`, `at-least-once` |
| Overflow | `reject-publish` |
| Bounds | `x-max-length=100000`, `x-max-length-bytes=104857600` |

RabbitMQ applies at most one regular policy to a queue. Matching regular
policies are not merged; the highest-priority match wins, and equal-priority
matches are ambiguous. The delayed-retry settings therefore must be merged into
the single effective regular policy rather than added as a second matching
policy.

RabbitMQ 4.3+ semantics, confirmed against the 4.4 quorum-queue documentation:

- `basic.nack` increments `x-acquired-count` but **not** `x-delivery-count`.
- `basic.reject` increments both.
- Client crash or connection loss increments both.
- `x-delivery-limit` is evaluated against `x-delivery-count`; a message
  redelivered more times than the limit is dropped or dead-lettered.
- RabbitMQ explicitly warns that consumers using `basic.nack(requeue=true)` and
  relying on the delivery limit for poison messages must switch to
  `basic.reject`, otherwise messages can be redelivered indefinitely.
- Quorum delayed retry is available from 4.3. Policy keys
  `delayed-retry-type`, `delayed-retry-min` and `delayed-retry-max` are
  supported for `quorum_queues`, and the delay formula is
  `min(min_delay * delivery_count, max_delay)`. With type `failed`, only
  deliveries whose count was incremented are delayed; `nack` returns are not.

### Root cause

The defect is a settlement classification error, not a missing retry limit.
Unexpected internal exceptions are routed through the dependency-pause
settlement. That settlement uses a requeueing `nack`, which does not advance the
broker delivery count, so the existing delivery limit and DLX are never
reached. Because the consumer processes deliveries sequentially, one
deterministic exception blocks every later message in the queue. The same
catch-all can also misclassify a failed `ack` or a failed `pause` as a
dependency outage.

## Goals / Non-Goals

**Goals:**

- Bound deterministic internal exceptions with the broker's durable delivery
  count and existing DLX/DLQ.
- Keep dependency and rejection-store outages outside the failed-delivery
  budget.
- Enumerate and merge any matching regular policy without discarding existing
  keys, and stop rather than guess when precedence or ownership is ambiguous.
- Keep policy management credentials operator-only and separate from the API
  and consumer runtime.
- Preserve the existing queue, messages, volume and DLX/DLQ topology.
- Record every policy application or verification with previous and resulting
  definitions, without credentials.
- Make the failure class observable without payload or secret exposure.
- Prove the exact terminal behavior and delayed-retry formula with an isolated
  RabbitMQ 4.4.1 test.

**Non-Goals:**

- No exactly-once delivery claim, producer-level fault isolation or post-commit
  durability guarantee.
- No new queue, dead-letter topology or application-level attempt store.
- No automatic DLQ drain, replay or TTL decision.
- No global ingestion circuit breaker.
- No production readiness, production rollout or production threshold decision.
- No L5 graceful-shutdown or H1 CI integration work.
- No change to T1, T5, O1, O2, R-02 or R-03.

## Failure classification and settlement matrix

| # | Failure class | Persistence effect | Proposed settlement | Delivery budget | Loss / blockage risk | Idempotency |
|---|---|---|---|---|---|---|
| 1 | Permanent validation rejection | Masked rejection row committed | Ack after commit; no retry | Not consumed | No loss; only pauses if rejection store is unavailable | `rejectionKey` unique |
| 2 | Invalid/unauthorized producer identity | Rejection row | Ack after commit; no retry | Not consumed | No loss | `rejectionKey` unique |
| 3 | PostgreSQL outage | None | Cancel + `nack(requeue=true)`; probe; resubscribe | **Not consumed** | No loss; backlog stays in queue | Event key unique on recovery |
| 4 | Enumerated transient transaction failure | `PROCESSING_FAILED` row after bounded retries | Ack after rejection commit; if rejection write fails, pause/nack | Not consumed by pause | No loss | Event/rejection keys unique |
| 5 | Rejection-store outage, budget or rate limit | None | Pause path (`cancel` + `nack(requeue=true)`); hard budget stays paused | **Not consumed** | No loss; possible indefinite queued backlog | `rejectionKey` unique |
| 6 | Unexpected programming exception | None | **No ack, no pause; `basic.reject(requeue=true)`** | Consumes the shared delivery limit per reject | No loss; bounded by limit then DLQ | Event/rejection keys protect post-commit redelivery |
| 7 | Channel/tracked delivery unavailable during settlement | None | **No ack/nack/reject; leave unacked; connection-loss path** | Advances the shared delivery count via connection loss | No loss; broker redelivery | Idempotent |
| 8 | `basic.reject` throws | None | **No ack; no `nack` fallback; close channel/connection** | Advances the shared delivery count via connection loss | No loss; possible duplicate processing | Idempotent |
| 9 | Process termination with unacked delivery | Committed data may exist | Broker redelivery; normal classification | Advances the shared delivery count via connection loss | No loss | Duplicate/conflict handling |
| 10 | Exception after commit before ack | Event or rejection already committed | No ack; redelivery resolves duplicate | Advances the shared delivery count via connection loss | No loss, no second row | Event/rejection keys unique |
| 11 | DLX/DLQ unavailable or a rejecting target | Dead-lettered message retained in the source quorum queue | Broker at-least-once dead-letter retry; classic rejecting-DLQ fixture demonstrates the transfer after capacity is freed | Already exceeded | At-least-once may duplicate; no exactly-once claim; quorum max-length is a soft bound | Dead-letter retry may duplicate to the DLX target |
| 12 | Delivery limit reached | None by the application | Broker dead-letters; no application ack | Terminal | DLQ alert; restricted raw payload | Duplicate-safe if replayed by an operator later |
| 13 | Delayed retry active | None | Broker holds the returned message until its delay elapses | Applies to incremented counts only | Latency, not loss | Idempotent |
| 14 | Repeated dependency pauses | None | Cancel + `nack(requeue=true)` repeatedly | **Not consumed** | No DLQ from pauses | Idempotent |

The delivery limit is a **shared broker failed-delivery threshold**. Reject
retries, channel/connection failure redeliveries and process-termination
redeliveries consume the same budget; it is not a dedicated internal-exception
counter.

## Decisions

### D1 — Add a sixth delivery outcome for unexpected internal failures

The five message-level classes remain, and a sixth class is added:
**unexpected internal processing failure**. It is defined by exclusion: an
exception that is not a classified validation/identity rejection, not a
dependency or storage unavailability, and not one of the enumerated transient
SQLSTATEs.

Rationale: the existing five classes cannot express a programming defect. Known
dependency outcomes are already typed by the processor; anything else is a
defect or an unclassified failure and must not masquerade as an outage.

Alternative considered: treat every exception as a transient message-level
failure and write `PROCESSING_FAILED`. Rejected. The database may be the failing
dependency, an internal bug is not a permanent rejection, and writing a
rejection row can fail or mislead operators.

### D2 — Use the native broker delivery count via `basic.reject(requeue=true)`

For class 6 only:

1. Do not acknowledge.
2. Do not cancel, pause or resubscribe.
3. Settle once with `basic.reject(delivery, requeue=true)`.
4. Let the quorum queue's delivery count and `x-delivery-limit` provide the
   durable attempt bound and final DLX path.

Rationale: the broker counter is durable, survives process restarts, is already
configured, and is exposed as `x-delivery-count`. `basic.reject` is the
documented settlement that increments the delivery count on RabbitMQ 4.3+.

Alternatives considered:

- **In-memory attempt map + `nack(requeue=false)`**: lost on restart, requires
  eviction, cannot survive rolling restarts, and `nack` still does not advance
  the broker count. Rejected.
- **Application retry queue or `x-attempt` header with republish**: durable, but
  adds topology, publish/ack atomicity, duplicate windows and operator
  provisioning. Not justified while the native limit exists. Rejected for this
  change.
- **Immediate `basic.reject(requeue=false)`**: too aggressive on the first
  internal exception and removes the bounded retry opportunity. Rejected as the
  sole policy.
- **Keep the current `pause` + `nack(requeue=true)`**: this is the defect.
  Rejected.

### D3 — Treat 20 as a shared broker failed-delivery threshold

`RABBITMQ_DELIVERY_LIMIT=20` is a shared broker failed-delivery threshold, not
a dedicated internal-exception counter. The same threshold is consumed by:

- `basic.reject(requeue=true)` retries for unexpected internal failures;
- channel or connection failure with outstanding unacknowledged deliveries;
- process termination with unacknowledged deliveries.

Dependency `nack(requeue=true)` returns do not increment the delivery count and
do not consume this budget. The exact terminal delivery count remains broker
behavior and must be measured by an isolated RabbitMQ 4.4.1 test; the configured
number is not asserted as the number of processor executions.

The adapter's `ConsumerDelivery.deliveryCount` (default `1` when the header is
absent) is observability data, not the authoritative settlement counter. No
application decision uses it.

`-1` is prohibited. `buildBrokerOperatorConfig` already enforces an integer
minimum of 1; configuration parsing, effective-policy verification and tests
must additionally reject an effective policy value of `-1`, `0` or another
negative value.

### D4 — Delayed retry uses the documented formula, not an example table

Broker version 4.4.1 supports quorum delayed retry. The approved settings are:

| Policy key | Value |
|---|---|
| `delayed-retry-type` | `failed` |
| `delayed-retry-min` | `1000` ms |
| `delayed-retry-max` | `30000` ms |

The contract is:

```text
delay = min(minimum_delay * delivery_count, maximum_delay)
```

With `1000`/`30000`, the expected delay is 1000 ms at delivery count 1, 2000 ms
at count 2, 3000 ms at count 3, 4000 ms at count 4, continuing until the
30000 ms cap at count 30. The RabbitMQ 4.4 documentation's worked example says
"fourth return and beyond: 30000 ms", which is inconsistent with its own
formula. Tests SHALL use the formula and measured timings with reasonable
tolerances, and SHALL NOT encode that example's fourth-retry value as a fixed
expectation. The cap is asserted only at the delivery count where
`minimum_delay * count` reaches `maximum_delay`.

Type `failed` applies only to returns that increment the delivery count
(`basic.reject`, process/channel failure). Dependency `nack(requeue=true)`
returns do not increment the count and are not delayed. The delay is
broker-side: the consumer does not sleep, and it continues processing other
available deliveries.

Alternative considered: type `all` or `returned`. Rejected. `all` would delay
dependency pauses, extending outages unnecessarily; `returned` would target
exactly the wrong class.

### D5 — Enumerate, merge and never assume policy definitions combine

RabbitMQ applies at most one regular policy to a queue. Matching policies are
not merged; the highest-priority match wins and equal priority is ambiguous. The
installer therefore plans from a complete enumeration and fails closed.

Managed policy used only when no regular policy matches:

- Name: `audit.events.ingest.delayed-retry`.
- Pattern: `^audit\.events\.ingest$`.
- Priority: 10.
- Apply-to: `quorum_queues`.
- Definition: `delayed-retry-type=failed`, `delayed-retry-min=1000`,
  `delayed-retry-max=30000`.
- Vhost: the configured `RABBITMQ_VHOST` (default `/`), URL-encoded in the
  management API path.

#### Matching and ownership

- Read all regular policies from `GET /api/policies/{vhost}` and all operator
  policies from `GET /api/operator-policies/{vhost}`.
- A regular policy matches the ingest queue when its pattern matches
  `audit.events.ingest` and its `apply-to` targets quorum queues
  (`quorum_queues`, or `queues`).
- `classic_queues`, `streams` and `exchanges` do not include the quorum ingest
  queue. An unknown `apply-to` with a matching pattern stops rather than being
  assumed not to apply.
- Evaluate patterns with a documented conservative evaluator. If a pattern
  uses constructs whose RabbitMQ/JavaScript semantics cannot be proven
  equivalent, stop as unsupported instead of assuming it does not match.
- Cross-check the queue view's selected `policy` field against the enumerated
  matches. If the selected policy is not among them, stop.
- Ownership is established by an operator-approved allowlist of policy names
  that the installer may modify. The managed policy name is always service
  owned. Any other matching policy must be explicitly allowlisted.
- A matching policy's pattern is preserved. If it also matches other queues,
  the installer enumerates those queues and requires the existing-broker
  approval reference to cover every additional matching queue; otherwise it
  stops.

#### Decision table

| Regular policies matching | Required action |
|---|---|
| None, no name collision | Create the managed policy with the exact narrow pattern, priority 10, `apply-to=quorum_queues` and the three delayed-retry keys. |
| Exactly one, allowlisted or managed | Preserve its pattern, priority, apply-to and every existing definition key; add the three delayed-retry keys. |
| More than one | Stop before any mutation; name all matches. |
| Equal priority among matches | Stop as ambiguous, even if one would win by an undocumented tie-break. |
| One match, unapproved ownership | Stop; do not overwrite. |
| One match, unsupported regex | Stop as an unsupported/ownership conflict. |
| One match, broader pattern | Proceed only when the existing-broker approval covers every additional matching queue; otherwise stop. |
| A non-matching policy already uses the managed name | Stop as a name collision. |
| Existing policy has some but not all delayed-retry keys, or different values | Stop; do not silently replace. |
| Existing policy has an incompatible `delivery-limit` or dead-letter/overflow override | Stop before mutation. |
| Operator policy overrides delayed-retry or delivery-limit safety | Stop before mutation. |

#### Merge algorithm

1. Enumerate and classify all regular and operator policies.
2. Apply every stop condition above before any write.
3. With no matching regular policy, build the managed definition:
   `delayed-retry-type=failed`, `delayed-retry-min=1000`,
   `delayed-retry-max=30000`.
4. With exactly one matching, approved policy:
   - read its complete definition;
   - if any delayed-retry key is present, accept only the exact full approved
     triple, otherwise stop;
   - otherwise add the three keys;
   - preserve every other key, the pattern, the priority and `apply-to`
     unchanged;
   - enumerate every queue matched by the policy's pattern and apply-to and
     require the existing-broker approval reference to cover any queue other
     than the ingest queue.
5. Send one `PUT /api/policies/{vhost}/{name}` with the planned definition.
6. Re-enumerate after the write. Exactly one regular policy must match. If a
   second match exists, stop and report a postcondition failure; never create a
   second matching policy to "combine" definitions.
7. Never delete, purge or recreate the queue, policy, exchange, binding or
   volume. Policy application is dynamic and non-destructive.

The installer reports the policy name in its apply/verify result and never
uses queue declaration arguments for delayed retry.

### D6 — Separate operator-only management, startup verification and audit

Policy management is deliberately outside the API/consumer runtime.

#### Credential separation

- The policy-management credential is a dedicated operator account (for
  example `audit-policy-manager`) stored only in `.env.operator` or the
  operator secret store. It is created by the administrator bootstrap with a
  least-privilege tag set that permits policy read/write on the audit vhost
  (`policymaker`, plus `management` only if the installed RabbitMQ 4.4.1
  version requires it). The exact tag set is verified by tests.
- The ordinary AMQP producer and consumer accounts remain tag-less; they have
  no management HTTP access and cannot manage policies.
- The API and consumer runtime never receive the management URL, username or
  password. Runtime environment validation rejects or strips the
  policy-management keys. No application credential is reused.
- Management port exposure stays operator-only (loopback in development;
  network policy in any shared environment).

#### Process separation

- A separate operator entrypoint (for example
  `apps/api/scripts/broker-policy.ts`) has `apply` and `verify` modes. It
  imports pure planning code from `src/broker/policy.ts`; it is not imported by
  the API or consumer entrypoints.
- `apply` has `init` and `existing` modes. `init` may create the managed policy
  only when no regular policy matches; if one matches, it stops and requires
  existing-broker mode. `existing` requires an explicit owner approval
  reference. Either mode may be an approved infrastructure-init service; an
  operator may also run it once explicitly.
- `verify` is read-only. It is used by a one-shot startup gate that runs before
  the consumer. The long-running consumer process does not query or mutate
  policy; this satisfies the "consumer startup verifies only" constraint
  without putting management credentials in the runtime.
- Missing or mismatched policy makes the gate exit non-zero with the queue,
  expected policy, observed policy and remediation. The consumer does not
  start; its readiness is therefore a clear configuration failure.
- The installer refuses to modify an existing queue or policy without the
  existing-mode approval reference; the reference is recorded in the audit
  record. Fresh-environment infrastructure init is the only path that may
  create the managed policy without that reference.

Alternative considered: the long-running consumer could query the management
API with a read-only credential, or read an operator-written attestation file.
The first violates the operator-only credential boundary. The second adds a
trust/staleness artifact. The one-shot gate verifies live broker state and fails
closed before the consumer starts, so it is preferred.

#### Verification

Read `GET /api/queues/{vhost}/{queue}` and verify:

- `durable=true`, `auto_delete=false` and the existing queue arguments;
- declared `x-delivery-limit` is a positive integer equal to 20;
- the selected regular `policy` is the expected policy;
- `effective_policy_definition` deep-equals the planned merged or created
  definition;
- `operator_policy` / `effective_operator_policy_definition` do not override
  `delayed-retry-type`, `delayed-retry-min`, `delayed-retry-max` or
  `delivery-limit` unsafely, and do not divert the documented DLX/DLQ or
  overflow behavior;
- any effective `delivery-limit` is a positive integer equal to 20; `-1`,
  zero, negative or a different positive value fails.

Retry the effective-view read a small bounded number of times (for example five
attempts with 200 ms delay) because policy application to a quorum queue may
not be immediately visible. Exhausting the retries is a clear operator error,
not a silent pass.

#### Audit record

- Before any `PUT`, write a durable JSON-lines audit record with timestamp,
  vhost, policy name, previous definition (or `null`), planned resulting
  definition, mode, approval reference and intended result.
- After the write and verification, append the actual result and exact verified
  definition. Record no-op verifications and failed conflict checks too.
- Sink: an operator-configured file outside the repository (mode `0600`,
  append-only) or the captured operator/init log. Never the API/consumer
  runtime log.
- The record contains no password, authorization header, connection URL,
  token, cookie or other credential.
- If the audit record cannot be written before mutation, the installer stops
  without modifying the policy.

### D7 — Settlement failure handling and catch restructuring

The catch-all `pause()` in `enqueue` is removed as the handler for delivery
processing errors. The chain catch remains only as a last-resort transport
safety net; it SHALL NOT acknowledge, SHALL NOT call `pause()` and SHALL close
the connection so redelivery and delivery-count advancement occur.

Per-delivery handling:

- `processor.process` is wrapped in `try/catch`.
- An unexpected throw calls `settleInternalFailure(delivery, error)`.
- `settleInternalFailure` records the label-free counter and sanitized log,
  then:
  - If stopped, channel absent or delivery no longer tracked: no settlement is
    attempted and no error is thrown. Connection loss already owns redelivery.
  - Otherwise call `reject(delivery, true)` once. On success, remove it from
    `tracked`.
  - If `reject` throws: keep it tracked, attempt `channel.close()`, then
    `connection.close()` if needed, and swallow close errors. Never ack, never
    `nack(requeue=true)`.
- `ack` is wrapped: a failed `ack` does not call `pause`; it closes the channel
  or connection so the broker redelivers. The event/rejection row is already
  durable; redelivery is absorbed idempotently.
- `pause()` becomes null-safe:
  - If the channel is absent, do not cancel or nack; the connection-loss path
    reconnects.
  - If the consumer tag is absent, do not cancel.
  - Each `nack` in `nackTracked` is guarded; a thrown nack stops the loop and
    allows connection reset instead of throwing out of `pause`.
- The dependency pause path still uses `cancel` + `nack(requeue=true)` and
  still probes and resubscribes. It never calls `reject`.
- The classified-rejection path still persists and then acks. It never calls
  `reject`.
- The bounded transient path still retries and records `PROCESSING_FAILED`.
  It never calls `reject`.

### D8 — No application rejection row for unexpected internal failures

The following are deliberately not done for class 6:

- No `PROCESSING_FAILED` insert. The database may be the failing dependency,
  and the class is not a classified permanent rejection.
- No new rejection reason, schema migration or event-contract change.
- No raw payload copy to PostgreSQL.

The DLQ is the durable operator-visible evidence and retains the original
message for diagnosis. The existing `PROCESSING_FAILED` path remains scoped to
bounded transient event-insert failures where the database is healthy enough to
commit.

### D9 — Observability with bounded fields

- Counter `audit_ingest_internal_failures_total`, no labels, incremented once
  per observed unexpected exception regardless of settlement outcome.
- `IngestMetrics.recordInternalFailure()`.
- `SafeLogger.internalFailure()` with only:
  - `phase`: `processing` or `settlement`;
  - `settlement`: `rejected`, `channel_unavailable`, `reject_failed`,
    `ack_failed` or `settlement_failed`;
  - optional `deliveryCount` integer;
  - optional `redelivered` boolean.
  No exception message, error name, stack, SQL text, body, headers, token or
  secret.
- Prometheus alert `AuditInternalConsumerFailures`:
  `increase(audit_ingest_internal_failures_total[5m]) > 0`, zero delay,
  warning severity.
- Existing `AuditDlqDepth` remains unchanged and critical.
- Any Grafana addition is count-only; no payload or message preview.

## RabbitMQ 4.4.1 implications

- `basic.reject` is the correct AMQP 0.9.1 settlement for poison-message
  handling on quorum queues. The adapter must expose it; `amqplib` supports
  `channel.reject(message, requeue)`.
- `x-delivery-count` is present on redelivery; the adapter already extracts it.
  It must not be used to decide the retry limit.
- Delayed retry exists in 4.4.1 and is configured by policy. It applies to
  quorum queues only. The policy must not be applied to classic queues (`apply
  to` is explicit). The documented delay formula is authoritative; the worked
  example's fourth-retry value is inconsistent and is not encoded in tests.
- Only one regular policy applies to a queue; matching policy definitions are
  not merged. Highest priority wins and equal priority is ambiguous. The
  installer therefore enumerates all matches, creates one narrow policy when
  none exists, or merges into the single allowlisted match; it never creates a
  second matching policy assuming the broker will combine definitions.
- At-least-once dead-lettering keeps dead-lettered messages in the source
  quorum queue until the target confirms. When the target rejects a transfer,
  the dead-letter worker retries automatically after
  `dead_letter_worker_publisher_confirm_timeout` (RabbitMQ 4.4.1 default
  **180000 ms**; investigation observed about **179.3 s**). The isolated
  acceptance test uses a **classic** rejecting DLQ fixture, explicitly
  configures **1000 ms** with a temporary `advanced.config`, verifies
  `{ok,1000}` with `rabbitmqctl eval`, and observes the second transfer after
  capacity is freed with no broker restart, application restart or manual
  source re-drive (passing run: 6350 ms total settle window, 399 ms after
  capacity was freed). An application restart is only an optional
  immediate-recovery operator action. At-least-once may duplicate; exactly-once
  is not claimed. A quorum `max-length` is a soft bound and can overshoot, so it
  is not a true rejecting fixture. The classic DLQ is a test fixture only;
  production uses a quorum DLQ. The disposable harness uses a temporary host
  bind directory (a test-only fixture, removed after the run, not a production
  volume); a separate `docker restart` test preserved the pending transfer and
  both messages, and automatic recovery followed capacity release (**998 ms**
  observed, no application restart). Changing DLX/strategy/queue arguments while
  unconfirmed dead-letter messages exist requires an operator-safe procedure.
- A policy change is dynamic and non-destructive. It does not require deleting
  the queue or its volume. This task does not execute the change; the
  implementation task applies it only to the project's development broker after
  approval.
- Do not use `x-delivery-limit=-1`; the broker documentation explicitly does
  not recommend it, and the repository configuration already enforces a
  minimum of 1.

## Consumer state and sequencing details

- The consumer remains sequential. A reject returns the delivery to the broker;
  the delayed copy is not delivered until its delay elapses, so the consumer can
  process later messages in the meantime.
- `tracked` is the set of unacknowledged deliveries on the current channel. It
  is cleared on connection loss. Settlement handlers must check it before
  acting to avoid settling a delivery already returned by a dead channel.
- `generation` and `connectionLost` guards remain unchanged.
- The consumer remains subscribed after a reject; no resubscribe is needed.
- On repeated internal failures of the same message, the broker increments the
  count each time. The consumer does not see the message again until the delay
  expires.
- Prefetch remains unchanged. Delayed messages do not occupy a consumer
  delivery slot.
- Startup topology verification remains passive (`checkExchange`,
  `checkQueue`). The policy is applied by the operator installer and verified by
  a one-shot operator-controlled startup gate; the long-running consumer
  receives no management credential and does not create, update or delete the
  policy.

## Proposed source and test changes

| File | Change |
|---|---|
| `apps/api/src/amqp/types.ts` | Add `reject(delivery, requeue)` to `ConsumerChannel`. |
| `apps/api/src/amqp/amqplib-consumer-adapter.ts` | Implement `reject` with `channel.reject(message, requeue)`. |
| `apps/api/src/ingestion/consumer.ts` | Remove catch-all pause for processing errors; add internal-failure settlement; null-safe pause/nack/ack; last-resort chain catch closes the connection. |
| `apps/api/src/ingestion/consumer.spec.ts` | Cover reject/no-pause, channel unavailable, reject throw, ack throw, dependency preservation, permanent rejection preservation, transient preservation. |
| `apps/api/src/amqp/amqplib-consumer-adapter.spec.ts` | Verify `basic.reject` and requeue flag. |
| `apps/api/src/metrics/metrics.registry.ts` | Add label-free `audit_ingest_internal_failures_total`. |
| `apps/api/src/metrics/ingest-metrics.ts` | Add `recordInternalFailure()`. |
| `apps/api/src/observability/safe-logger.ts` | Add sanitized `internalFailure()` event. |
| `apps/api/src/broker/policy.ts` | Pure policy enumeration, pattern/apply-to matching, ownership and precedence planning, merge, effective verification and audit-record types. |
| `apps/api/src/broker/bootstrap.ts` | Existing topology/accounts; add dedicated policy-management account provisioning; no application policy mutation. |
| `apps/api/src/broker/config.ts` | Operator-only policy management config: URL, dedicated credential, managed name/pattern/priority, apply-to, delayed-retry values, ownership allowlist, apply mode/approval reference and audit sink. |
| `apps/api/scripts/broker-policy.ts` | One-shot `apply`/`verify` operator entrypoint; audit record; refuses existing-broker mutation without an approval reference. |
| `apps/api/src/broker/policy.spec.ts`, `apps/api/src/broker/bootstrap.spec.ts`, `apps/api/src/broker/config.spec.ts` | Policy planning, merge/conflict, authorization, audit and configuration tests. |
| `apps/api/src/config/env.validation.ts` and specs | Reject or strip policy-management credentials from the API/consumer runtime environment. |
| `infra/docker-compose.yml` | One-shot policy apply/verify init services and consumer startup dependency; no management credentials in runtime services. |
| `.env.example` and the operator runbook | Document the dedicated operator-only policy-management credential, ownership allowlist, existing-broker approval reference and audit sink. |
| `apps/api/test/integration/broker-policy.integration.spec.ts` | Ephemeral-broker enumeration/merge/conflict/audit acceptance tests. |
| `apps/api/test/integration/bounded-failure.integration.spec.ts` | Ephemeral-broker poison-message, shared-budget and delayed-retry acceptance tests. |
| `infra/prometheus/audit-alerts.yml` | Add internal-failure alert; keep DLQ alert. |
| `docs/messaging.md`, `docs/security.md`, `docs/adr/0003-...md`, `docs/decision-register.md` | Implementation-phase documentation updates; ADR remains Proposed. |
| `openspec/specs/audit-event-ingestion/spec.md` | Sync only after implementation, review and archive. |

No database schema, event schema or OpenAPI change.

## Test and acceptance criteria

### Unit (Vitest, 100% statements/branches/functions/lines)

1. Processor throw → exactly one `reject(delivery, true)`; no `ack`, `nack` or
   `cancel`; consumer stays subscribed.
2. Repeated internal failures across delivery counts 1..N → one reject per
   delivery, no pause. A fake broker stops at the limit; no infinite loop.
3. Dependency `paused` → `cancel` + `nack(requeue=true)`; no reject;
   resubscribe after probe (existing behavior preserved).
4. Rejection-store hard budget and rate limit → same pause path; no reject.
5. Permanent validation rejection → ack only; no reject.
6. Enumerated transient failure → bounded retries and `PROCESSING_FAILED` ack;
   no reject.
7. Channel absent during internal failure → no settlement and no thrown error.
8. `reject` throws → no ack, no nack, channel/connection close attempted.
9. `ack` throws → no pause, no second ack, connection reset path.
10. `pause` with absent channel/tag → no throw.
11. `recordInternalFailure` called once; sanitized logger receives only bounded
    fields and no error message/body.
12. Adapter sends `basic.reject` with the exact requeue flag.
13. Metric is label-free and initialized to zero.
14. Policy enumeration: no match → create; one allowlisted match → merge
    preserving every existing key; multiple matches, equal priority, unapproved
    ownership, broad pattern without approved blast radius, unsupported regex,
    unknown apply-to, name collision, partial or different delayed-retry keys,
    incompatible delivery-limit/DLX/overflow definitions, and operator-policy
    precedence conflicts → stop with no PUT.
15. Policy postcondition: exactly one regular policy matches after apply; no
    second matching policy is created.
16. Effective verification: selected policy and exact effective definition;
    operator override of delayed retry; operator `delivery-limit` of `-1`, zero
    or another value; missing policy; bounded visibility retry; exhausted retry.
17. Management authorization: runtime environment rejects or strips management
    credentials; producer/consumer credentials receive 401/403 on policy
    endpoints; the dedicated credential is required; the policy installer is
    not imported by API/consumer entrypoints.
18. Audit: create/merge/no-op/conflict records include previous and resulting
    definitions; no credentials; audit-write failure prevents mutation.
19. Delivery limit `-1`, `0` and negative → configuration/verification failure.
20. Policy configuration defaults: `failed`, `1000`, `30000`; invalid values
    fail.

### Isolated RabbitMQ 4.4.1 integration (ephemeral container, not the shared stack)

1. An ephemeral RabbitMQ 4.4.1 container with a quorum queue,
   `x-delivery-limit=2` (or 3), DLX/DLQ, at-least-once and small delayed-retry
   values publishes a deterministic poison message; record the observed
   delivery count and exact dead-letter attempt. Assert DLQ arrival and no
   application ack. Verify that reject retries, channel/connection loss and
   process termination consume the same shared threshold.
2. Measure actual delayed-retry timings against
   `min(minimum_delay * delivery_count, maximum_delay)` with a documented
   tolerance. Verify `basic.reject` is delayed, process/channel failure
   redelivery is delayed, `basic.nack(requeue=true)` is not delayed and
   dependency pauses do not advance the delivery count. Do not assert the
   worked-example fourth-retry value.
3. Repeated `basic.nack(requeue=true)` more than the limit leaves the message in
   the ingest queue, does not advance the delivery count and does not
   dead-letter it.
4. Process crash/connection loss with an unacked delivery increments the count,
   applies the `failed` delay and eventually dead-letters at the configured
   limit.
5. Post-commit/pre-ack redelivery produces no duplicate event or rejection row.
6. Applying the policy to an existing queue and existing allowlisted policy
   preserves the queue, messages, volume and every existing policy key; a fresh
   environment produces equivalent effective settings.
7. The conflict matrix stops without mutation: multiple matches, equal
   priority, unapproved ownership, broad pattern without approved blast radius,
   unsupported regex, name collision, partial/different delayed-retry keys,
   incompatible delivery-limit/DLX/overflow definitions and operator precedence
   conflicts. The audit record captures the failed result.
8. Management authorization: the producer and consumer AMQP accounts cannot
   manage policies; verify-only mode cannot mutate; missing policy makes the
   startup gate fail and the consumer does not start.
9. Delivery-limit `-1` is rejected by configuration and by effective
   verification.
10. A classic rejecting-DLQ fixture demonstrates source retention and automatic
    later transfer of the second message with its unique ID and `x-death` after
    the configured settle timeout; the disposable test explicitly configures
    and verifies `dead_letter_worker_publisher_confirm_timeout=1000` and needs
    no broker/application restart or manual re-drive. A quorum max-length
    diagnostic shows the soft bound/overshoot; at-least-once duplication is
    allowed; the temp-bind disposable harness confirms the pending transfer and
    both messages survive `docker restart` and recover automatically after
    capacity release.

### Acceptance criteria

1. Unexpected `processor.process` exception → no ack, no cancel/pause, one
   `reject(requeue=true)`, consumer remains subscribed.
2. The shared broker delivery count advances on each reject and on
   channel/connection or process-termination redelivery; the configured limit
   leads to `audit.events.dlq`; the exact terminal count is documented from
   isolated evidence and is not claimed to equal 20 processor executions.
3. Dependency/rejection-store pause → `cancel` + `nack(requeue=true)`; repeated
   pauses do not consume the budget or dead-letter.
4. Permanent rejection → masked row committed, then ack; no reject.
5. Transient transaction failure → bounded retries and `PROCESSING_FAILED`; no
   internal reject.
6. Channel absent → no settlement; reconnect/redelivery preserves the message.
7. Reject throws → no ack, no nack fallback, close/reconnect.
8. Ack throws → no duplicate row; redelivery absorbed idempotently.
9. Crash and post-commit/pre-ack redelivery remain idempotent.
10. No acknowledgement before event or rejection commit.
11. Internal-failure metric/alert/log are sanitized; no payload, SQL, token,
    secret or unrestricted exception message.
12. Queue arguments still verify limit, DLX/DLQ, at-least-once, overflow and
    bounds; exactly one regular policy matches; its exact effective definition
    verifies delayed retry; no queue, message or volume is deleted. Dead-letter
    evidence uses a classic rejecting-DLQ fixture with an explicitly configured
    and verified settle timeout; quorum max-length is treated as a soft bound;
    automatic recovery after capacity release and restart survival are
    demonstrated in the temp-bind disposable harness and are not a
    production-volume claim.
13. `-1` delivery limit is rejected everywhere.
14. Delayed retry is `failed`/1000/30000 and follows
    `min(minimum_delay * delivery_count, maximum_delay)` within measured
    tolerances; reject and process/channel failure redeliveries are delayed;
    `nack` returns are not delayed and do not advance the count; no fixed
    fourth-retry value is asserted.
15. Strict OpenSpec validation passes; backend coverage stays global and
    per-file at 100%.
16. No exactly-once or producer fault-isolation claim is made.
17. A matching regular policy is merged without losing any existing key; no
    second matching policy is created; multiple matches or ambiguity stop
    without mutation.
18. Policy management credentials are operator-only and absent from API and
    consumer runtime environments; producer/consumer AMQP accounts cannot
    manage policies.
19. Existing-broker application requires a separate owner approval reference;
    fresh init can create the managed policy.
20. Apply/verify runs write an audit record with previous and resulting
    definitions and no credentials; audit-write failure prevents mutation.
21. Missing or mismatched policy makes the startup gate fail and the consumer
    does not start.

## Security and sensitive-data handling

- Unexpected internal failures can send the original, unredacted message to
  `audit.events.dlq`. This is accepted residual risk for the safety net.
- DLQ permissions remain restricted to operations. Existing application
  producer/consumer credentials cannot read the DLQ and no new permission is
  added.
- No automatic replay, drain, purge or requeue operation is added.
- No payload logging or dashboard exposure. Observability is count/status only.
- Existing DLQ retention is not reduced or changed. TTL/access remains T6/open;
  no TTL is invented here.
- Sensitive real-application data is not authorized for a pilot until DLQ
  retention/access and producer sanitization are explicitly reviewed.
- The sanitized internal-failure log must not include exception messages, SQL
  text, headers, bodies, tokens or secrets. Error names are also not used as
  metric labels.
- Policy-management credentials are operator-only. They are never provided to
  the API or consumer runtime, never reused as producer/consumer AMQP
  credentials, and the ordinary application accounts remain tag-less. The
  management port is reachable only through the operator network.
- Policy audit records contain previous and resulting policy definitions but
  no password, authorization header, connection URL, token or cookie.
- No HMAC identifier storage is introduced (T5 remains open).

## Failure and data-loss analysis

- **No ack before commit:** unchanged. Internal failures never ack.
- **Post-commit exception:** redelivery hits the unique `eventId`/content hash
  or the stable `rejectionKey`; no duplicate row.
- **Pre-commit exception:** redelivery reprocesses normally; no loss.
- **Reject failure:** no ack; connection close forces broker redelivery, which
  increments the count.
- **Channel loss:** no settlement; broker redelivery after reconnect.
- **Shared delivery budget:** reject retries, channel/connection loss and
  process termination all consume the same broker limit. A crash loop and an
  internal defect therefore share one bound; the service does not claim a
  separate internal-exception counter.
- **Policy conflict:** multiple matches, ambiguity, unapproved ownership or a
  precedence conflict stop before any write, leaving the queue, messages and
  effective policy untouched.
- **Audit sink unavailable:** the installer stops before mutation; no policy
  change is made without a durable record.
- **Policy missing at startup:** the verification gate fails closed and the
  consumer does not start; this is a configuration failure, not silent
  fallback.
- **DLX/DLQ unavailable/rejecting target:** at-least-once dead-lettering retains
  the message in the source queue until the target confirms. When the target
  rejects a transfer, the dead-letter worker retries automatically at the
  configured settle timeout; a classic rejecting-DLQ fixture demonstrates the
  later transfer after capacity is freed; at-least-once may duplicate. A quorum
  `max-length` is a soft bound and can overshoot. `reject-publish` backpressures
  publishers. The temp-bind disposable harness demonstrates restart survival and
  automatic recovery; it is a test-only fixture, not a production volume.
- **Every message fails internally:** each message gets at most the broker
  budget, then DLQ; throughput collapses and the DLQ can fill, but no message
  is silently acknowledged or dropped. A global circuit breaker is a separate
  decision and is not added.
- **Delayed retry adds latency:** a failed message may wait up to 30 seconds
  between attempts. It does not block other deliveries.
- **Exact limit semantics:** configuration does not imply an exact execution
  count; the isolated test is the evidence.
- **No exactly-once claim:** at-least-once delivery and idempotent database
  identities remain the guarantee.

## Migration and rollback plan

1. Implement and unit-test the consumer, adapter, metrics/logger, pure policy
   planner and operator-only policy entrypoint with 100% coverage.
2. Run the isolated RabbitMQ 4.4.1 integration suite; record the observed
   terminal delivery count and measured delayed-retry timings against the
   formula.
3. Provision the dedicated policy-management account with the administrator
   bootstrap; store the credential only in the operator environment and verify
   producer/consumer negative access.
4. Fresh environment: run the approved infrastructure-init `policy apply`
   (creates one narrow policy) followed by `policy verify` before the consumer.
5. Existing broker: obtain separate explicit owner authorization, supply the
   approval reference and ownership allowlist, and run `policy apply` in
   existing-broker mode. It enumerates current policies, stops on any conflict,
   otherwise merges only the three delayed-retry keys, audits the previous and
   resulting definitions and verifies the exact effective policy.
6. Start the consumer only after the verification gate succeeds; run a
   synthetic poison-message acceptance test and inspect the count-only
   metric/alert and DLQ arrival.
7. Rollback: restore the previous policy definition from the audit record, or
   remove the managed policy if this change created it. Do not delete the
   queue, its messages or its volume. Removing only the delayed-retry policy
   restores the previous timing; rolling back the consumer code alone would
   reintroduce the infinite-loop defect, so prefer fix-forward or pause
   consumption until a fix is available. No production deployment is proposed.

## Risks / Trade-offs

- **Shared delivery budget:** crash redeliveries and internal rejects share the
  same limit. This is intentional; a crash loop must also be bounded.
- **Delayed retry also delays crash redelivery:** type `failed` applies to any
  incremented count. This is acceptable and documented.
- **Raw payload in DLQ:** internal failures bypass the service rejection store.
  Mitigated by restricted access, alerts, no replay and the pilot gate; T6
  retention remains open.
- **Policy precedence and merge:** another regular or operator policy can win,
  and RabbitMQ does not merge multiple matching policies. Mitigated by complete
  enumeration, a service-owned allowlist, explicit approval for every additional
  matching queue, merge only when exactly one policy matches, and postcondition
  verification that exactly one policy remains.
- **Pattern-evaluator divergence:** RabbitMQ's regex engine may differ from
  JavaScript's. Mitigated by a documented conservative evaluator and stopping
  on unsupported patterns rather than assuming no match.
- **Ownership and blast radius:** a matching policy may belong to another team
  or its pattern may cover other queues. Mitigated by the operator-approved
  ownership allowlist, explicit approval for every additional matching queue,
  and a no-overwrite stop.
- **Dedicated credential lifecycle:** the policy-management account can become
  a new operational secret. Mitigated by operator-only storage, least privilege,
  rotation procedure and negative tests that application accounts cannot use
  it.
- **Audit sink durability:** a failed audit write must not leave an
  unrecorded policy change. Mitigated by writing the planned record before the
  mutation and stopping if the sink is unavailable.
- **Startup gate dependency:** a missing or mismatched policy blocks the
  consumer. This is intentional fail-closed behavior, with an actionable error.
- **Exact attempt count uncertainty:** mitigated by isolated evidence; no spec
  claim of exactly 20 executions.
- **Internal errors are not permanently recorded in PostgreSQL:** operators
  rely on DLQ evidence and alerts. If a durable application record becomes
  mandatory, it needs a separate design that handles database outages.
- **Alert noise:** a programming defect causes repeated rejects and a DLQ
  arrival. That is desirable operationally; a global circuit breaker is
  deferred.
- **Management API eventual consistency:** mitigated by bounded verification
  retries; failure is explicit.
- **No automatic DLQ recovery:** intentional; a drain/replay tool is deferred.

## Approval gates before implementation/runtime

- Owner approval of this amended OpenSpec change, including the policy
  enumeration/merge rules, separate operator-only management authorization,
  shared delivery-limit semantics, formula-based delayed-retry tests and audit
  record.
- Owner approval of the dedicated policy-management account and the
  operator-approved ownership allowlist.
- Separate explicit owner authorization, with a recorded approval reference,
  before applying the policy to an existing development broker. Fresh
  infrastructure init may create the managed policy only under the approved
  infrastructure-init path.
- Approval to apply the managed policy to the project development broker; this
  task does not execute it.
- Approval to run the isolated RabbitMQ 4.4.1 integration container; it must
  not use the persistent `audit-*` broker or PostgreSQL.
- No production deployment, production threshold or DLQ retention decision is
  requested or implied.

## Open questions (deferrable)

- Production DLQ TTL and access policy remain T6/T3 decisions; they do not
  change this design or its tasks.
- Production alert thresholds remain T9; the development alert uses a
  five-minute increase greater than zero.
- Whether a future operational tool should drain/replay the DLQ through the
  normal classification path remains deferred; this change adds no such tool.

## Pilot implications

- The current defect can block ingestion indefinitely on a deterministic
  internal exception. The bounded-reject policy should be implemented before a
  pilot that depends on continuous audit delivery.
- The change is narrow: no schema, event-contract or OpenAPI change, no new
  queue, and reuse of the existing quorum queue, delivery limit and DLQ.
- Delayed retry and effective-policy verification should be in place before
  pilot acceptance; DLQ operational tooling can be a separate approved change.
- Policy application requires the operator-only installer/verification gate and,
  on an existing broker, separate owner authorization with a recorded approval
  reference.
- This remains development/synthetic-data scope. No production-readiness,
  exactly-once, R-02 or R-03 claim is made.
