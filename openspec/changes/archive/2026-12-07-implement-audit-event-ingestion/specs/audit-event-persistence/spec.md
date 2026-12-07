# Spec Delta: Audit Event Persistence

## Purpose

Defines the append-only PostgreSQL model, database-assigned receipt time,
idempotent event insert, conflict detection, stable rejection identity, batch
uniqueness under concurrency, the canonical content hash under the
owner-approved R-05 semantics, and the transaction boundary that precedes
acknowledgement.

## ADDED Requirements

### Requirement: Append-only data model

The service SHALL store accepted events in `audit_events` and rejected
messages in `ingestion_rejections`. The schema SHALL enforce a unique
`eventId`, a partial unique `(producerId, batchId, batchSequence)` index, a
`batchSequence < batchTotal` check, a unique `rejectionKey`, and append-only
application privileges.

#### Scenario: Initial migration creates the model

- **WHEN** the migration runs as the migration role
- **THEN** both tables, their indexes and constraints exist
- **AND** the application role has `INSERT` and `SELECT` only

#### Scenario: Duplicate event ID is impossible

- **WHEN** two rows with the same `eventId` are inserted
- **THEN** the unique constraint permits only one stored row

#### Scenario: Duplicate batch position is impossible

- **WHEN** two rows with the same `producerId`, `batchId` and
  `batchSequence` are inserted
- **THEN** the partial unique index permits only one stored row

#### Scenario: Out-of-range batch position is impossible

- **WHEN** a row would have `batchSequence >= batchTotal`
- **THEN** the check constraint rejects it

#### Scenario: Duplicate rejection key is impossible

- **WHEN** two rejection rows with the same `rejectionKey` are inserted
- **THEN** the unique constraint permits only one stored row

#### Scenario: Application role cannot mutate history

- **WHEN** the application role attempts `UPDATE`, `DELETE` or DDL on either
  table
- **THEN** PostgreSQL denies the operation

#### Scenario: Migration and application roles are separate

- **WHEN** the service connects with the application URL
- **THEN** it does not own the schema and cannot run migrations
- **AND** it does not hold the migration role's credentials

### Requirement: Runtime and migration credentials are separate

The runtime service SHALL use only the restricted application connection, and
`DATABASE_URL` SHALL authenticate as `audit_app`. Migrations SHALL use only
the migration connection. Migration commands SHALL require
`DATABASE_MIGRATION_URL` and fail clearly if it is absent; they SHALL NOT fall
back to the runtime `DATABASE_URL`. No runtime service SHALL receive migration
privileges.

#### Scenario: Runtime cannot migrate

- **WHEN** the runtime service attempts DDL or a migration command with its
  application connection
- **THEN** PostgreSQL or the migration tool denies the operation

#### Scenario: Migration role is not a runtime credential

- **WHEN** the runtime environment is inspected
- **THEN** it does not contain the migration role's credentials
- **AND** only the migration command uses `DATABASE_MIGRATION_URL`

#### Scenario: Missing migration URL fails closed

- **WHEN** a migration command runs without `DATABASE_MIGRATION_URL`
- **THEN** it fails with a clear configuration error
- **AND** it does not fall back to the runtime `DATABASE_URL`

### Requirement: Runtime rejects privileged database identities

The runtime `DATABASE_URL` username SHALL be exactly `audit_app`. Startup
SHALL reject `POSTGRES_USER`, `audit_migrator`, any other superuser/operator
identity, or any other username. The development `CREATEDB` privilege used
for a shadow database SHALL be refused when `NODE_ENV=production`.

#### Scenario: Runtime rejects a non-application database identity

- **WHEN** the runtime `DATABASE_URL` username is not exactly `audit_app`
  (including `POSTGRES_USER`, `audit_migrator` or any superuser)
- **THEN** startup fails with a clear configuration error
- **AND** the service does not connect with that identity

#### Scenario: Production refuses development CREATEDB

- **WHEN** the role bootstrap runs with `NODE_ENV=production`
- **THEN** it refuses to grant the development `CREATEDB` privilege
- **AND** it reports a clear configuration error

### Requirement: Database-assigned received time

`receivedAt` SHALL be assigned from the database clock inside the insert
transaction. Producer-controlled `occurredAt` SHALL NOT determine retention
or incremental traversal.

#### Scenario: Receipt time comes from the database

- **WHEN** an event is inserted
- **THEN** `receivedAt` is the database clock value for that transaction

#### Scenario: Producer clock skew does not move retention

- **WHEN** `occurredAt` is far in the past or future
- **THEN** `receivedAt` remains the database receipt time
- **AND** retention is not calculated from `occurredAt`

### Requirement: Idempotent insert and conflict detection

The event insert SHALL use `ON CONFLICT (eventId) DO NOTHING`. When no row is
inserted, the service SHALL read the existing row and classify the delivery:
same trusted producer and content hash means an idempotent duplicate; any
difference means `CONFLICTING_EVENT_ID`. The original row SHALL remain
unchanged.

#### Scenario: Identical redelivery is a duplicate

- **WHEN** an existing `eventId` is redelivered by the same producer with the
  same content hash
- **THEN** the delivery is acknowledged as an idempotent duplicate
- **AND** no row is added or changed

#### Scenario: Different content is a conflict

- **WHEN** an existing `eventId` is reused with a different content hash
- **THEN** the delivery is recorded as `CONFLICTING_EVENT_ID`
- **AND** a structured security-alert log and metric are emitted
- **AND** the original row is unchanged

#### Scenario: Different producer is a conflict

- **WHEN** an existing `eventId` is reused by a different trusted producer
- **THEN** the delivery is recorded as `CONFLICTING_EVENT_ID`
- **AND** it is not accepted as a duplicate

#### Scenario: Concurrent identical deliveries store once

- **WHEN** two identical deliveries of a new `eventId` race
- **THEN** exactly one row is stored
- **AND** the other delivery is acknowledged as a duplicate

#### Scenario: Concurrent conflicting deliveries store once

- **WHEN** two different contents race for the same new `eventId`
- **THEN** exactly one row is stored
- **AND** the losing delivery is recorded as `CONFLICTING_EVENT_ID`

### Requirement: Stable rejection identity

The schema SHALL enforce a unique `rejectionKey` so that ordinary AMQP
redelivery cannot create duplicate rejection rows or inflate the rejection
row/byte budgets. The exact key derivation, domain separator, length-prefixed
encoding and missing-message-ID fallback are defined by
`ingestion-rejection-store`; the insert SHALL use
`ON CONFLICT (rejectionKey) DO NOTHING`.

#### Scenario: Same rejected delivery stores once

- **WHEN** the same rejected AMQP delivery is redelivered after an
  acknowledgement failure
- **THEN** exactly one rejection row exists for its `rejectionKey`
- **AND** the redelivery is acknowledged as an idempotent duplicate
- **AND** the budget is not incremented a second time

#### Scenario: Distinct messages remain distinct

- **WHEN** two messages have the same body but different AMQP `messageId`
  values and the same trusted principal
- **THEN** their rejection keys differ
- **AND** two rejection rows are stored

#### Scenario: Concurrent duplicate rejections store once

- **WHEN** two consumers race to store the same rejection key
- **THEN** exactly one row is stored
- **AND** the loser confirms the existing row and acknowledges only after
  that confirmation

### Requirement: Duplicate rejection acknowledgement and budget

A new rejection row SHALL increment the budget once. A duplicate SHALL be
acknowledged only after the existing durable row is confirmed by key and SHALL
NOT increment the budget. The first stored row SHALL remain authoritative; a
different classification by later software SHALL NOT create or update a
second row.

#### Scenario: Duplicate rejection does not increment the budget

- **WHEN** a redelivery resolves to an existing rejection key
- **THEN** the row and byte budget counters are unchanged
- **AND** the duplicate is acknowledged only after the existing row is
  confirmed

#### Scenario: Classification change does not duplicate

- **WHEN** the same delivery is later classified with a different reason
- **THEN** the existing row is unchanged
- **AND** no second row is inserted
- **AND** the first reason remains the stored diagnostic

### Requirement: Batch uniqueness and concurrent classification

The service SHALL enforce one item per `(producerId, batchId, sequence)`.
When the batch index fires, it SHALL re-check the `eventId` before recording
`DUPLICATE_BATCH_SEQUENCE`, so a concurrent idempotent duplicate is not
misclassified as an integrity error (R-06).

#### Scenario: Duplicate position with a different event ID

- **WHEN** a second event with a different `eventId` uses an already stored
  batch position
- **THEN** it is recorded as `DUPLICATE_BATCH_SEQUENCE`
- **AND** the original row is unchanged

#### Scenario: Concurrent identical event at the same position

- **WHEN** two copies of the same event race for the same batch position
- **THEN** one row is stored
- **AND** the other is classified as an idempotent duplicate, not
  `DUPLICATE_BATCH_SEQUENCE`

#### Scenario: Concurrent different events at the same position

- **WHEN** two different events race for the same batch position
- **THEN** one row is stored
- **AND** the other is recorded as `DUPLICATE_BATCH_SEQUENCE`

#### Scenario: Batch positions are producer-scoped

- **WHEN** two producers use the same `batchId` and sequence
- **THEN** both positions can be stored independently

#### Scenario: Batch counts remain exact

- **WHEN** a batch is queried by direct persistence assertions after
  duplicates and rejections
- **THEN** the stored item count and rejection count match the expected
  outcomes
- **AND** no duplicate rejection row inflates the counts

### Requirement: Canonical content hash

The service SHALL compute SHA-256 over the RFC 8785 canonicalization of the
event after normalization, validation, redaction and unresolved-identifier
removal, using the exact pinned `canonicalize@5.1.0` package. The hash SHALL
be stable across JSON key order and insignificant whitespace.

#### Scenario: Key order does not change the hash

- **WHEN** two equivalent events differ only in JSON object key order
- **THEN** their content hashes are identical

#### Scenario: Whitespace does not change the hash

- **WHEN** two equivalent events differ only in insignificant JSON
  whitespace
- **THEN** their content hashes are identical

#### Scenario: A real content change changes the hash

- **WHEN** a non-redacted field value changes
- **THEN** the content hash changes

#### Scenario: Server-owned envelope fields are not hashed

- **WHEN** the content hash is computed
- **THEN** it covers the canonical event body only
- **AND** server-owned `receivedAt` and `redactedPaths` are not hash inputs
- **AND** their presence or absence does not change the hash

### Requirement: R-05 approved hash equivalence

R-05 is owner-approved for M2/v1 on 2026-12-06. Differences exclusively in
values removed or masked before hashing SHALL be treated as equivalent, and
the first successfully persisted event SHALL remain authoritative. The
service SHALL NOT claim that every difference in the original producer
payload is detectable.

#### Scenario: Masked-only difference is a duplicate (R-05 approved)

- **WHEN** two deliveries differ only in a value that redaction masks
- **THEN** their canonical events and content hashes are identical
- **AND** the second delivery is treated as an idempotent duplicate
- **AND** the first successfully persisted event remains authoritative

#### Scenario: Removed identifier difference is a duplicate

- **WHEN** two deliveries differ only in an unresolved actor identifier that
  is removed before hashing
- **THEN** their content hashes are identical
- **AND** the second delivery is treated as an idempotent duplicate

#### Scenario: The R-05 residual is not overclaimed

- **WHEN** the service documents conflict detection
- **THEN** it states that differences exclusively in removed or masked values
  are not detectable
- **AND** it states that a deny-list change can alter the hash of a
  redelivered original payload and produce a false conflict
- **AND** it does not claim HMAC storage, T5 approval or post-commit
  durability

### Requirement: Commit precedes acknowledgement

The consumer SHALL commit the transaction that wrote the event or rejection
before acknowledging the delivery. For a duplicate rejection it SHALL confirm
the existing durable row before acknowledging. It SHALL NOT claim durability
beyond the configured PostgreSQL deployment and its recovery policy (R-03).

#### Scenario: Commit success allows acknowledgement

- **WHEN** the event or rejection transaction commits
- **THEN** the delivery may be acknowledged

#### Scenario: Duplicate rejection requires confirmed durable row

- **WHEN** the rejection insert resolves to an existing row
- **THEN** the service reads and confirms that row
- **AND** only then acknowledges the delivery

#### Scenario: Rollback forbids acknowledgement

- **WHEN** the transaction rolls back
- **THEN** the delivery is not acknowledged

#### Scenario: Crash after commit is redelivered

- **WHEN** the process crashes after commit and before acknowledgement
- **THEN** the broker redelivers the message
- **AND** the redelivery is absorbed as a duplicate

#### Scenario: No post-commit durability claim

- **WHEN** the service reports its guarantee
- **THEN** it states at-least-once delivery and at-most-once storage per
  `eventId` and per `rejectionKey`
- **AND** it does not claim survival of a database restore beyond the open
  backup and recovery policy
