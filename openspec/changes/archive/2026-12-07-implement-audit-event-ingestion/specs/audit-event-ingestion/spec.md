# Spec Delta: Audit Event Ingestion

## Purpose

Defines how an audit event travels from a producer through RabbitMQ into the
ingestion consumer, including pre-provisioned topology, least-privilege broker
accounts, delivery classification, acknowledgement, outage behaviour, the
broker message-size bound and operational visibility.

## ADDED Requirements

### Requirement: Pre-provisioned durable broker topology

The topology SHALL be provisioned before runtime startup: a durable topic
exchange, a durable quorum ingest queue bound to the v1 routing key, and a
dead-letter exchange and queue used only after the delivery limit. Queue
overflow SHALL reject publishes rather than drop messages. The bootstrap
management verifier SHALL verify exchange/queue properties, arguments, DLX
configuration and bindings before the consumer starts.

#### Scenario: Bootstrap declares the documented topology

- **WHEN** the bootstrap procedure runs against a healthy broker
- **THEN** it declares the durable `audit.events` topic exchange, the
  `audit.events.ingest` quorum queue bound to `audit.event.v1`, and the
  `audit.events.dlx` / `audit.events.dlq` dead-letter pair
- **AND** the ingest queue uses `overflow = reject-publish`, the configured
  delivery limit and the configured length/byte bounds

#### Scenario: Bootstrap verifies topology before consumer startup

- **WHEN** the bootstrap management verifier runs with the configured topology
- **THEN** it verifies exchange/queue durability and type, every expected queue
  argument including DLX/DLQ configuration, and both expected bindings
- **AND** startup fails clearly on any mismatch
- **AND** the verifier never deletes, recreates or silently alters a resource

#### Scenario: Consumer passively verifies existence

- **WHEN** the runtime consumer starts after bootstrap verification
- **THEN** it verifies the expected exchange and queue exist using read-only
  passive checks
- **AND** it subscribes only after existence verification succeeds
- **AND** it performs no declaration, binding, deletion or alteration
- **AND** it has no management permission and does not verify arguments itself

#### Scenario: Development quorum group size is explicit

- **WHEN** the topology is provisioned against the documented single-node
  development broker
- **THEN** the quorum queues are declared with initial group size `1`
- **AND** the configuration permits `1` only through the explicit
  local-development setting, never as a production default

#### Scenario: Existing topology does not match

- **WHEN** the broker already holds an exchange, queue or binding with
  different properties, arguments or routing configuration
- **THEN** the bootstrap management verifier fails with a clear configuration
  error before consumer startup
- **AND** the service does not delete, recreate or silently alter the existing
  resource
- **AND** an operator or the administrator must repair it explicitly

#### Scenario: Queue overflow rejects the publish

- **WHEN** the ingest queue reaches its configured length or byte limit
- **THEN** the broker returns a negative publisher confirm
- **AND** no queued message is dropped from the head of the queue

### Requirement: Least-privilege broker accounts

The development broker SHALL use three dedicated accounts:
`audit-bootstrap` for administrative topology/account provisioning only,
`audit-producer-dev` for publishing to the designated exchange only, and
`audit-consumer-dev` for consuming from the designated queue only. The runtime
consumer SHALL NOT connect as an administrator. The bootstrap account SHALL
NOT be used by the runtime consumer or the synthetic producer. No account
SHALL carry the `impersonator` tag.

#### Scenario: Producer cannot consume

- **WHEN** `audit-producer-dev` attempts to consume from
  `audit.events.ingest`
- **THEN** the broker denies the operation

#### Scenario: Consumer cannot publish

- **WHEN** `audit-consumer-dev` attempts to publish to `audit.events`
- **THEN** the broker denies the operation

#### Scenario: Consumer cannot administer

- **WHEN** `audit-consumer-dev` attempts to declare, bind, delete or alter a
  queue or exchange, or call a management write API
- **THEN** the broker or management API denies the operation

#### Scenario: Bootstrap is not a runtime account

- **WHEN** the runtime consumer or synthetic producer starts
- **THEN** neither connects with `audit-bootstrap` credentials
- **AND** no runtime process holds administrative broker credentials

#### Scenario: No account carries impersonator

- **WHEN** the three development accounts are inspected
- **THEN** none carries the `impersonator` tag

### Requirement: Synthetic producer publish lifecycle

The synthetic producer SHALL publish persistent v1 events with mandatory
routing, publisher confirms, a broker-validated `user_id`, and handlers for
confirms, returns and timeouts. It SHALL generate a UUID AMQP `messageId` once
per logical publication and preserve it across retries. It SHALL preserve the
contract `eventId` across retries. It SHALL connect only as
`audit-producer-dev`.

#### Scenario: Confirmed publish

- **WHEN** the broker confirms a persistent, routed publish
- **THEN** the producer records the publish as successful

#### Scenario: Returned unroutable message

- **WHEN** a published message is unroutable and the broker returns it
- **THEN** the producer treats the return as a publish failure
- **AND** retries with the same `eventId`, `messageId` and body

#### Scenario: Return followed by a positive confirm is still a failure

- **WHEN** the broker returns an unroutable message and then sends a positive
  confirm for the same publish
- **THEN** the producer records the publish as failed
- **AND** retries with the same `eventId`, `messageId` and body

#### Scenario: Negative confirm from backpressure

- **WHEN** the broker returns a negative confirm because the queue rejected
  the publish
- **THEN** the producer treats it as a publish failure and retries or holds
  the event with the same `eventId`, `messageId` and body

#### Scenario: Confirm timeout

- **WHEN** no confirm or return arrives within the configured timeout
- **THEN** the producer treats the publish as failed and retries with the
  same `eventId`, `messageId` and body

#### Scenario: Producer identity is set and validated

- **WHEN** the synthetic producer publishes
- **THEN** it sets `user_id` to its authenticated username
- **AND** the broker validates the value against the connection username
- **AND** a differing `user_id` is refused by the broker

### Requirement: Five-class delivery outcome

Each delivery SHALL be classified as accepted, idempotent duplicate,
permanent rejection, dependency or storage unavailable, or transient
message-level failure. The class SHALL determine acknowledgement, retry and
pause behaviour. A single invalid message SHALL NOT pause the consumer.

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

### Requirement: Acknowledge only after durable persistence

The consumer SHALL acknowledge a delivery only after the transaction writing
the accepted event or the rejection row has committed. It SHALL NOT
acknowledge an unstored event or rejection. A duplicate rejection SHALL be
acknowledged only after the existing durable rejection row has been confirmed.

#### Scenario: Accepted event commit precedes acknowledgement

- **WHEN** the accepted-event insert commits
- **THEN** the consumer acknowledges the delivery

#### Scenario: Rejection commit precedes acknowledgement

- **WHEN** a new rejection insert commits
- **THEN** the consumer acknowledges the delivery

#### Scenario: Duplicate rejection is confirmed before acknowledgement

- **WHEN** the rejection insert resolves to an existing row by `rejectionKey`
- **THEN** the consumer reads and confirms that durable row
- **AND** acknowledges only after the confirmation
- **AND** no second row is stored and the budget is not incremented again

#### Scenario: Rolled-back transaction is not acknowledged

- **WHEN** the event or rejection transaction rolls back
- **THEN** the consumer does not acknowledge the delivery

#### Scenario: Crash after commit before acknowledgement

- **WHEN** the process crashes after commit but before acknowledgement
- **THEN** the broker redelivers the message
- **AND** the redelivery is classified as an idempotent duplicate, not a
  second stored event

### Requirement: Dependency-outage pause and recovery

On database or rejection-store unavailability the consumer SHALL cancel
consumption, return in-flight messages with `nack(requeue=true)`, probe with
bounded backoff, passively verify the pre-provisioned topology and resubscribe
after recovery. It SHALL NOT dead-letter the backlog or deliberately consume
the delivery budget.

#### Scenario: PostgreSQL outage

- **WHEN** PostgreSQL becomes unavailable
- **THEN** the consumer cancels consumption, requeues in-flight messages and
  exposes a paused state
- **AND** messages remain in the ingest queue

#### Scenario: Pause returns messages without closing the channel

- **WHEN** the consumer pauses because a dependency is unavailable
- **THEN** it cancels the consumer and returns every unacknowledged delivery
  with `nack(requeue=true)`
- **AND** it does not close the channel or connection while holding messages

#### Scenario: PostgreSQL recovery

- **WHEN** PostgreSQL becomes available again
- **THEN** the consumer probes successfully, passively verifies the topology,
  resubscribes and clears the paused state
- **AND** the backlog is processed without loss

#### Scenario: Rejection store unavailable

- **WHEN** the rejection store cannot durably accept a rejection row
- **THEN** the consumer pauses without acknowledging the delivery

### Requirement: Broker outage and reconnect

On broker connection loss the consumer SHALL NOT acknowledge before durable
persistence. It SHALL reconnect with bounded backoff, passively verify the
pre-provisioned topology, resubscribe and classify broker redeliveries
normally. Connection-loss redeliveries and delivery counts SHALL be observable
and SHALL alert before the configured delivery limit.

#### Scenario: Broker outage and reconnect

- **WHEN** the broker connection is lost while messages are unacknowledged
- **THEN** the consumer does not acknowledge them before durable persistence
- **AND** it reconnects with bounded backoff, passively verifies the
  pre-provisioned topology and resubscribes
- **AND** broker-redelivered messages are classified normally
- **AND** connection-loss redeliveries and delivery-count increments are
  observable through metrics
- **AND** an alert fires before messages approach the configured delivery
  limit

#### Scenario: Queue fills during a pause

- **WHEN** the ingest queue reaches its configured limit while the consumer
  is paused
- **THEN** publishers receive negative confirms or returned messages
- **AND** no backlog message is dead-lettered because of the pause

### Requirement: Delivery-limit DLQ safety net

Only messages that exceed the quorum-queue delivery limit SHALL reach the
restricted dead-letter queue. Classified rejections SHALL NOT be sent to the
DLQ, and every DLQ arrival SHALL raise an alert. Delivery-count pressure SHALL
be observable and SHALL alert before the limit is reached.

#### Scenario: Poison message reaches the DLQ

- **WHEN** a message repeatedly crashes the consumer until the delivery limit
  is exceeded
- **THEN** the broker dead-letters it to `audit.events.dlq`
- **AND** the arrival is observable through the broker's queue metrics and the
  documented DLQ alert rule fires
- **AND** access remains restricted to operations

#### Scenario: Classified rejection stays out of the DLQ

- **WHEN** a delivery is permanently rejected by classification
- **THEN** it is recorded in `ingestion_rejections`
- **AND** it is not dead-lettered by the broker

#### Scenario: Delivery-count pressure alerts before the limit

- **WHEN** a message's delivery count approaches the configured delivery limit
- **THEN** the delivery-count metric exposes the pressure
- **AND** the documented alert fires before the limit is exceeded

### Requirement: Broker-enforced message-size bound

RabbitMQ SHALL be configured with `max_message_size = 1048576` (1 MiB). The
broker limit is a broker-level setting, not a per-queue setting. The
application event limit SHALL remain 65,536 bytes. A 65,537-byte payload SHALL
be delivered to the service and rejected by application validation; a payload
above 1 MiB SHALL be refused by the broker before consumer delivery.

#### Scenario: 65,537-byte payload reaches application validation

- **WHEN** a producer publishes a 65,537-byte body
- **THEN** the broker delivers it because it is below the 1 MiB maximum
- **AND** the service rejects it as `PAYLOAD_TOO_LARGE`
- **AND** the rejection stores only safe metadata, size and SHA-256
- **AND** the delivery is acknowledged after the rejection commits

#### Scenario: Payload above 1 MiB is refused by the broker

- **WHEN** a producer publishes a body above 1,048,576 bytes
- **THEN** the broker refuses the publish with a channel exception
- **AND** the producer treats the channel exception as a publish failure
- **AND** the consumer never buffers or classifies the body
- **AND** no application rejection row is created for that publish

#### Scenario: The limit is documented as broker-level

- **WHEN** the configuration and runbook are inspected
- **THEN** `max_message_size = 1048576` is documented as a broker-level
  setting
- **AND** it is not described as a per-queue or per-vhost setting

#### Scenario: The 64 KiB–1 MiB residual is documented

- **WHEN** a body is between 65,536 and 1,048,576 bytes
- **THEN** it is delivered to the service, buffered within the 1 MiB bound,
  and rejected by application validation
- **AND** the residual interval is documented rather than claimed to be
  pre-delivery enforced

### Requirement: Ingestion observability

The service SHALL expose bounded-label metrics for accepted, duplicate and
rejected outcomes, rejection reasons, pause state, processing time, receipt
lag, redactions, rejection-store volume against budget, duplicate rejections,
connection-loss redeliveries and delivery count.

#### Scenario: Outcomes are counted

- **WHEN** deliveries are accepted, duplicated or rejected
- **THEN** the corresponding counters increase with bounded label values

#### Scenario: Pause state is visible

- **WHEN** the consumer pauses or resumes
- **THEN** the pause gauge and outage counter reflect the transition

#### Scenario: Rejection-store pressure is visible

- **WHEN** rejection rows accumulate
- **THEN** the row and budget-ratio gauges expose the volume against the
  configured development budget

#### Scenario: Connection-loss pressure is visible

- **WHEN** broker connection loss causes redeliveries
- **THEN** the connection-loss redelivery counter and delivery-count metric
  expose the pressure
- **AND** the delivery-limit alert fires before the limit is reached
