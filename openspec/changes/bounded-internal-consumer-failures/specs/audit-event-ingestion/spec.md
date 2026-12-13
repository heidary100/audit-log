# Spec Delta: Audit Event Ingestion

## RENAMED Requirements

- FROM: `### Requirement: Five-class delivery outcome`
- TO: `### Requirement: Delivery outcome classification`

## ADDED Requirements

### Requirement: Unexpected internal-failure settlement

An exception from delivery processing that is not a classified validation,
identity, dependency, storage or enumerated transient failure SHALL be treated
as an unexpected internal processing failure. The consumer SHALL NOT
acknowledge the delivery, SHALL NOT pause or cancel the consumer, and SHALL
settle it with `basic.reject` and `requeue=true`.

#### Scenario: Unexpected processor exception is rejected

- **WHEN** delivery processing throws an unclassified exception
- **THEN** the consumer does not acknowledge the delivery
- **AND** it does not cancel the consumer or enter the dependency-pause
  procedure
- **AND** it settles the delivery once with `basic.reject(requeue=true)`
- **AND** the broker delivery count increases
- **AND** the consumer remains subscribed for later deliveries

#### Scenario: No misleading rejection row

- **WHEN** an unexpected internal exception occurs
- **THEN** no `PROCESSING_FAILED` or other rejection row is written for that
  exception class
- **AND** the failure is recorded by the sanitized internal-failure counter and
  log

#### Scenario: Enumerated transient failure remains classified

- **WHEN** an event insert fails with one of the enumerated transient
  SQLSTATEs (`40001`, `40P01`, `57014`)
- **THEN** the bounded in-process retry and `PROCESSING_FAILED` path is used
- **AND** the unexpected-internal-failure settlement is not used

#### Scenario: Exception after commit before acknowledgement

- **WHEN** processing throws after the event or rejection transaction commits
  but before acknowledgement
- **THEN** no acknowledgement is sent for that attempt
- **AND** broker redelivery is classified as an idempotent duplicate or
  confirmed duplicate rejection
- **AND** no second event or rejection row is stored

### Requirement: Channel loss and settlement failure

When an unexpected internal failure cannot be settled because the channel or
tracked delivery is unavailable, the consumer SHALL leave the delivery
unacknowledged without throwing. If `basic.reject` throws, the consumer SHALL
NOT acknowledge the delivery and SHALL NOT fall back to
`basic.nack(requeue=true)`.

#### Scenario: Channel unavailable during settlement

- **WHEN** an unexpected internal exception occurs after the channel or tracked
  delivery is no longer available
- **THEN** the consumer performs no ack, nack or reject
- **AND** it does not throw from the failure handler
- **AND** the broker connection-loss redelivery path preserves the message

#### Scenario: Reject operation throws

- **WHEN** `basic.reject` throws while the delivery is still tracked
- **THEN** the consumer does not acknowledge the delivery
- **AND** it does not call `basic.nack(requeue=true)` as a fallback
- **AND** it closes the channel or connection so the broker redelivers the
  message
- **AND** the redelivery increments the delivery count

#### Scenario: Acknowledgement throws

- **WHEN** `basic.ack` throws after durable persistence
- **THEN** the consumer does not treat the delivery as acknowledged
- **AND** it closes the channel or connection so the broker redelivers the
  message
- **AND** the redelivery is absorbed idempotently without a second stored
  event or rejection row

### Requirement: Bounded internal-failure delivery limit

Unexpected internal failures SHALL be bounded by the queue's shared broker
delivery limit of 20. The limit is consumed by `basic.reject` retries,
channel/connection failure and process termination with unacknowledged
deliveries; it is not a dedicated internal-exception counter. The exact
terminal count SHALL be measured by an isolated RabbitMQ 4.4.1 test. A limit of
`-1`, zero or another negative value SHALL be rejected.

#### Scenario: Delivery limit is reached

- **WHEN** a message repeatedly fails with unexpected internal exceptions and
  its broker delivery count exceeds the configured limit
- **THEN** the broker dead-letters it to `audit.events.dlq` through
  `audit.events.dlx`
- **AND** the DLQ arrival alert fires
- **AND** the consumer does not acknowledge the message itself

#### Scenario: Terminal attempt count is evidence-based

- **WHEN** the isolated integration test publishes a deterministic poison
  message against an isolated RabbitMQ 4.4.1 quorum queue
- **THEN** it records the observed delivery and attempt count at which
  dead-lettering occurs
- **AND** the documentation reports that observed count instead of claiming
  the configured limit equals the number of processor executions

#### Scenario: Disabling the limit is rejected

- **WHEN** the delivery limit is configured as `-1`, zero or another negative
  value
- **THEN** configuration parsing fails
- **AND** bootstrap does not report the topology as valid

#### Scenario: Dead-letter target is unavailable

- **WHEN** the DLX or DLQ is unavailable, or a classic rejecting-DLQ test
  fixture rejects a dead-lettered message
- **THEN** at-least-once dead-lettering retains the message in the source
  quorum queue
- **AND** the message is not silently dropped
- **AND** after the target frees capacity, the dead-letter worker retries
  automatically at the configured
  `dead_letter_worker_publisher_confirm_timeout`
- **AND** the message appears in the DLQ with its unique identifier and
  `x-death.reason=rejected`
- **AND** the disposable test explicitly configures and verifies a short settle
  timeout; no broker restart, application restart or manual source re-drive is
  required
- **AND** at-least-once may duplicate the transfer; exactly-once is not claimed
- **AND** the configured overflow policy backpressures publishers

#### Scenario: Quorum max-length is a soft bound

- **WHEN** a quorum DLQ is configured with `x-max-length=1` and
  `x-overflow=reject-publish`
- **THEN** the quorum queue may accept or overshoot more than the configured
  maximum length
- **AND** it is not used as a true rejecting fixture
- **AND** the classic DLQ is a test fixture only; the production DLQ remains a
  quorum queue

#### Scenario: Pending dead-letter transfer survives a broker restart

- **WHEN** a durable quorum source retains a dead-lettered message because the
  classic rejecting-DLQ fixture is full, and the disposable broker is restarted
- **THEN** the pending transfer and both messages remain accounted for
- **AND** after capacity is freed, the dead-letter worker retries automatically
  at the configured settle timeout and the retained message appears in the DLQ
  with its unique identifier and `x-death.reason=rejected`
- **AND** no application restart or manual source re-drive is required
- **AND** the harness uses a temporary host bind directory, a disposable test
  fixture that is not a production volume and is removed after the run
- **AND** at-least-once may duplicate; exactly-once is not claimed

#### Scenario: Failed-delivery budget is shared

- **WHEN** reject retries, channel/connection failure redeliveries or
  process-termination redeliveries occur for the same message
- **THEN** they consume the same broker delivery limit
- **AND** the service does not maintain a separate internal-exception attempt
  counter

### Requirement: Delayed retry for failed deliveries

The ingest queue SHALL use delayed retry in `failed` mode with minimum delay
`1000` milliseconds and maximum delay `30000` milliseconds. The delay contract
is `min(minimum_delay * delivery_count, maximum_delay)`. Tests SHALL measure
actual timings with tolerances and SHALL NOT assert a fixed fourth-retry value
from examples. `basic.reject` and process/channel failure redeliveries SHALL be
delayed; `basic.nack(requeue=true)` returns SHALL not be delayed or advance the
delivery count.

#### Scenario: Reject retry is delayed

- **WHEN** an internal failure is settled with `basic.reject(requeue=true)`
- **THEN** the broker delays redelivery according to the formula
- **AND** the measured delay is within the documented test tolerance

#### Scenario: Process or channel failure is delayed

- **WHEN** a consumer process terminates or its channel/connection is lost with
  an unacknowledged delivery
- **THEN** broker redelivery is delayed by the `failed` policy
- **AND** the delivery count increased

#### Scenario: Formula and cap are measured

- **WHEN** the isolated test observes successive failed-delivery delays
- **THEN** each measured value is bounded by the formula and a documented
  tolerance
- **AND** the cap is verified only at the delivery count where the minimum
  times count reaches the maximum
- **AND** the test does not assert the inconsistent worked-example fourth-retry
  value

#### Scenario: Dependency nack is not delayed

- **WHEN** the consumer returns a delivery with `basic.nack(requeue=true)` for a
  dependency outage
- **THEN** the return is not delayed by the `failed` policy
- **AND** the delivery count does not advance

### Requirement: Regular policy conflict safety

Before any change, the installer SHALL enumerate all regular policies whose
pattern and apply-to target `audit.events.ingest`, with their complete metadata
and definitions. With no match it SHALL create the narrowly scoped managed
policy. With exactly one match it SHALL preserve every existing key and set only
the three delayed-retry keys. With multiple matches, ambiguity, unapproved
ownership or precedence conflict it SHALL stop without modifying any policy.

#### Scenario: No matching policy

- **WHEN** no regular policy matches the ingest queue
- **THEN** the installer creates the narrowly scoped managed policy
- **AND** the queue, its messages and its volume remain in place

#### Scenario: One matching policy is merged

- **WHEN** exactly one approved regular policy matches the ingest queue
- **THEN** the installer preserves its pattern, priority, apply-to and every
  non-delayed-retry definition key
- **AND** it sets only `delayed-retry-type`, `delayed-retry-min` and
  `delayed-retry-max` to the approved values
- **AND** it does not delete, purge or recreate the queue or a volume

#### Scenario: Multiple matching policies

- **WHEN** more than one regular policy matches the ingest queue
- **THEN** the installer stops before any policy modification
- **AND** it names all matching policies in the error

#### Scenario: Equal-priority ambiguity

- **WHEN** multiple matching regular policies have equal priority
- **THEN** the installer treats the precedence as ambiguous and stops before any
  policy modification

#### Scenario: Unapproved policy ownership

- **WHEN** the single matching regular policy is not in the operator-approved
  ownership allowlist
- **THEN** the installer stops before any policy modification
- **AND** it does not overwrite the policy

#### Scenario: Unapproved blast radius

- **WHEN** the single matching policy's pattern also matches queues other than
  `audit.events.ingest`
- **THEN** the installer requires the existing-broker approval reference to
  cover every additional matching queue
- **AND** it stops when the approval does not cover them

#### Scenario: Managed policy name collision

- **WHEN** a non-matching policy already uses the managed policy name
- **THEN** the installer stops before any policy modification

#### Scenario: Existing definition violates safety

- **WHEN** the single matching policy's definition has an incompatible
  `delivery-limit` or an incompatible dead-letter or overflow override
- **THEN** the installer stops before any policy modification

#### Scenario: Precedence conflict

- **WHEN** an operator policy or another precedence condition would override the
  delayed-retry keys or the positive delivery limit
- **THEN** the installer stops before any policy modification
- **AND** it reports the conflicting policy and key

#### Scenario: Existing delayed-retry keys conflict

- **WHEN** the single matching policy has a partial delayed-retry key set or
  different delayed-retry values
- **THEN** the installer stops rather than silently replacing them

#### Scenario: Never create a second matching policy

- **WHEN** one regular policy already matches the ingest queue
- **THEN** the installer does not create another matching policy
- **AND** after application exactly one regular policy matches the queue

### Requirement: Effective policy verification

After installation, the installer SHALL verify the regular policy selected by
RabbitMQ and its exact effective definition. It SHALL verify that operator
policies do not override the delayed-retry values or invalidate the positive
delivery limit of 20. A missing, mismatched or unverifiable policy SHALL produce
a clear non-zero readiness/configuration failure.

#### Scenario: Selected policy and exact definition match

- **WHEN** the queue view is read after application
- **THEN** the selected regular policy is the expected policy
- **AND** its effective definition equals the expected merged or created
  definition

#### Scenario: Operator policy overrides delayed retry

- **WHEN** an effective operator policy sets a delayed-retry key to a different
  value
- **THEN** verification fails with a conflict message naming the operator policy
  and key

#### Scenario: Operator policy invalidates delivery limit

- **WHEN** an effective operator policy sets `delivery-limit` to `-1`, zero, a
  negative value or a value other than 20
- **THEN** verification fails
- **AND** the topology is not reported valid

#### Scenario: Missing policy

- **WHEN** the expected policy is absent at startup verification
- **THEN** the one-shot verification exits non-zero with an actionable message
- **AND** the consumer does not start

#### Scenario: Exact definition mismatch

- **WHEN** the queue's effective regular policy definition differs from the
  expected definition
- **THEN** verification fails and reports the policy name and mismatched keys

### Requirement: Operator-only policy management authorization

Policy installation SHALL be a distinct operator-controlled one-shot or approved
infrastructure-init process. Management credentials SHALL remain operator-only
and SHALL NOT reach the API or consumer runtime. Ordinary producer/consumer
AMQP accounts SHALL NOT manage policies. Existing-broker application SHALL
require separate owner authorization. Consumer startup SHALL verify the
effective policy through the operator-controlled gate without create, update or
delete.

#### Scenario: Runtime has no management credentials

- **WHEN** the API or consumer runtime environment is inspected
- **THEN** it contains no RabbitMQ management credential
- **AND** the runtime cannot create, update or delete a policy

#### Scenario: Application AMQP accounts cannot manage policies

- **WHEN** the producer or consumer AMQP account calls a policy management
  endpoint
- **THEN** the broker refuses the request

#### Scenario: One-shot or approved init installation

- **WHEN** an operator runs the policy installer once in init mode, or an
  approved infrastructure init runs it
- **THEN** it may create the managed policy only when no regular policy matches
- **AND** it applies or verifies the policy and exits
- **AND** it is not imported by the API or consumer runtime

#### Scenario: Existing broker requires separate authorization

- **WHEN** the installer runs in existing-broker mode without an explicit owner
  approval reference
- **THEN** it refuses to modify the policy

#### Scenario: Consumer startup verifies only

- **WHEN** the consumer startup gate runs
- **THEN** it verifies the effective policy using the operator credential
- **AND** it does not create, update or delete the policy
- **AND** the long-running consumer process receives no management credential

#### Scenario: Missing policy blocks startup

- **WHEN** the expected policy is missing at startup verification
- **THEN** the gate exits non-zero with a clear remediation message
- **AND** the consumer does not start

### Requirement: Policy application audit record

Every policy apply or verification run SHALL write an operator audit record
containing the policy name, vhost, previous definition, resulting or verified
definition, result, timestamp and any existing-broker approval reference. The
record SHALL contain no password, authorization header, connection URL, token
or other credential.

#### Scenario: Create or merge is audited

- **WHEN** the installer creates or merges the policy
- **THEN** it writes a record with the previous definition, resulting definition
  and result

#### Scenario: Verification is audited

- **WHEN** the installer verifies an unchanged policy
- **THEN** it writes a record with the previous and verified definition and
  result unchanged

#### Scenario: Conflict is audited

- **WHEN** installation stops because of a conflict
- **THEN** it writes a record with the failed result, reason and previous
  definition
- **AND** it does not write a resulting definition for an unmodified policy

#### Scenario: Audit record contains no credentials

- **WHEN** the audit record is inspected
- **THEN** it contains no password, authorization header, connection URL, token
  or other credential

#### Scenario: Audit write failure prevents mutation

- **WHEN** the audit record cannot be durably written before a policy change
- **THEN** the installer does not modify the policy

### Requirement: Internal-failure observability

The service SHALL expose a label-free `audit_ingest_internal_failures_total`
counter and emit a sanitized structured internal-failure event. It SHALL NOT
use dynamic labels or error names as metric labels, and SHALL NOT log raw
message bodies, SQL errors, secrets, tokens or unrestricted exception messages.

#### Scenario: Counter increments without dynamic labels

- **WHEN** an unexpected internal exception is observed
- **THEN** `audit_ingest_internal_failures_total` increases once
- **AND** the counter has no dynamic labels

#### Scenario: Sanitized failure log

- **WHEN** an internal failure is logged
- **THEN** the record contains only bounded settlement or phase values and
  optional delivery count or redelivered flags
- **AND** it contains no message body, SQL text, secret, token or unrestricted
  exception message

#### Scenario: Alert on increase

- **WHEN** the internal-failure counter increases within a five-minute window
- **THEN** the documented internal-failure alert fires
- **AND** the existing DLQ depth alert remains in place

### Requirement: Dependency pauses preserve the failed-delivery budget

Repeated dependency or rejection-store pauses SHALL NOT consume the
failed-delivery budget and SHALL NOT dead-letter the backlog. The pause path
SHALL continue to use `basic.cancel` and `basic.nack(requeue=true)` followed by
bounded probing and resubscription.

#### Scenario: Repeated dependency pauses

- **WHEN** a dependency outage causes more `nack(requeue=true)` returns than the
  configured delivery limit
- **THEN** the message remains in the ingest queue
- **AND** it is not dead-lettered
- **AND** its delivery count does not advance because of the nack

#### Scenario: Recovery drains the backlog

- **WHEN** the dependency recovers and the consumer resubscribes
- **THEN** the paused backlog is processed without loss
- **AND** no event or rejection is duplicated

### Requirement: Internal-failure DLQ handling

Unexpected internal failures MAY place the original unredacted message in the
restricted DLQ. The DLQ SHALL remain restricted to operations, SHALL NOT be
replayed automatically, SHALL NOT be logged or exposed casually, and its
existing retention SHALL NOT be reduced by this change.

#### Scenario: Restricted DLQ

- **WHEN** an internal-failure message reaches `audit.events.dlq`
- **THEN** application producer and consumer credentials cannot read it
- **AND** no automatic replay or drain operation runs

#### Scenario: No payload exposure

- **WHEN** operators inspect internal-failure observability
- **THEN** metrics, logs and dashboards expose counts and bounded status only
- **AND** no DLQ message body is displayed

#### Scenario: Sensitive real-data pilot gate

- **WHEN** a pilot would ingest sensitive real-application data
- **THEN** DLQ retention, DLQ access and producer sanitization are explicitly
  reviewed and approved first
- **AND** this change alone does not authorize such a pilot

## MODIFIED Requirements

### Requirement: Delivery outcome classification

Each delivery SHALL be classified as accepted, idempotent duplicate, permanent
rejection, dependency or storage unavailable, transient message-level failure,
or unexpected internal processing failure. The class SHALL determine
acknowledgement, retry, pause and dead-letter behaviour. A single invalid
message SHALL NOT pause the consumer.

#### Scenario: Accepted delivery

- **WHEN** a valid new event is inserted and committed
- **THEN** the delivery is acknowledged as accepted

#### Scenario: Idempotent duplicate

- **WHEN** the same producer redelivers an event with the same `eventId` and
  identical canonical content
- **THEN** the delivery is acknowledged as a duplicate and counted
- **AND** no second row is stored

#### Scenario: Permanent rejection does not pause

- **WHEN** a delivery fails a permanent validation, identity or persistence
  rule
- **THEN** a rejection row is committed and the delivery is acknowledged
- **AND** the delivery is never retried by the consumer
- **AND** the consumer continues processing other messages

#### Scenario: Transient message-level failure

- **WHEN** the database is healthy but the message transaction fails with one
  of the explicitly enumerated transient SQLSTATEs (`40001`, `40P01`, `57014`)
- **THEN** the consumer retries a bounded number of times with backoff
- **AND** if the retries still fail, records `PROCESSING_FAILED` and
  acknowledges after the rejection commits

#### Scenario: Unlisted SQLSTATE pauses

- **WHEN** the database returns a SQLSTATE that is not explicitly enumerated
  as message-level transient
- **THEN** the consumer pauses and does not acknowledge the delivery
- **AND** it does not record `PROCESSING_FAILED` for an unlisted
  dependency/deployment failure
- **AND** a rejection-write failure of any kind also pauses

#### Scenario: Dependency unavailable

- **WHEN** PostgreSQL or the rejection store is unavailable
- **THEN** the consumer pauses instead of acknowledging, rejecting or
  dead-lettering the delivery

#### Scenario: Unexpected internal processing failure is bounded

- **WHEN** delivery processing throws an exception that is not a classified
  validation, identity, dependency/storage or enumerated transient failure
- **THEN** the delivery is classified as an unexpected internal processing
  failure
- **AND** it is settled by rejection with requeue rather than by the dependency
  pause path
