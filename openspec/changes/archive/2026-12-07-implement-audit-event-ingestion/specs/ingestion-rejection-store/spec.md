# Spec Delta: Ingestion Rejection Store

## Purpose

Defines how classified rejections are recorded without retaining unredacted
secrets, how a stable rejection key makes ordinary AMQP redelivery idempotent,
how the store is bounded, how its failure and hard-budget exhaustion pause
ingestion, how an operator recovers capacity, and how a recoverable batch
identity is preserved.

## ADDED Requirements

### Requirement: Rejection reasons and required metadata

Every classified rejection SHALL be stored in `ingestion_rejections` with one
of the twelve documented reasons and the available safe metadata:
`receivedAt`, sanitized `detail`, `producerId`, `brokerUserId`,
`amqpMessageId`, canonical `eventId`, valid `batchId`, `bodySha256`,
`bodySize` and `rejectionKey`.

#### Scenario: Every reason is representable

- **WHEN** a delivery is rejected for any of `PAYLOAD_TOO_LARGE`,
  `MALFORMED_JSON`, `NESTING_TOO_DEEP`, `MISSING_PRODUCER_IDENTITY`,
  `UNKNOWN_PRODUCER`, `UNSUPPORTED_SCHEMA_VERSION`, `SCHEMA_VIOLATION`,
  `BATCH_SEQUENCE_OUT_OF_RANGE`, `PRODUCT_NOT_AUTHORIZED`,
  `CONFLICTING_EVENT_ID`, `DUPLICATE_BATCH_SEQUENCE` or `PROCESSING_FAILED`
- **THEN** the row records that exact reason
- **AND** the body size and SHA-256 are always present

#### Scenario: Event ID is stored only when canonical

- **WHEN** a parsed payload has a syntactically valid canonical `eventId`
- **THEN** the rejection row stores it
- **WHEN** the `eventId` is absent or non-canonical
- **THEN** the rejection row stores null

#### Scenario: Batch identity is recoverable

- **WHEN** a parsed payload contains a valid `batchId` even though the event
  is rejected for another reason
- **THEN** the rejection row stores the `batchId`
- **AND** the rejection can be attributed to the producer-scoped batch

#### Scenario: Unparseable body has no batch identity

- **WHEN** a body cannot be parsed
- **THEN** the rejection row stores no `batchId`
- **AND** the batch cannot be proven to have an integrity error from that
  rejection

#### Scenario: Detail is sanitized

- **WHEN** a rejection is stored
- **THEN** `detail` contains paths, keywords and safe classification text
- **AND** it contains no event values, raw body, token or stack trace

### Requirement: Stable rejection key

The service SHALL compute a 32-byte `rejectionKey` with SHA-256 over the
following unambiguous byte string:

```
domain             = UTF-8("audit-rejection:v1")
principalComponent = 0x01 || uint32BE(len(principalUtf8)) || principalUtf8
                     when the broker-validated principal is present
                   = 0x02
                     when it is missing
messageIdComponent = 0x01 || uint32BE(len(messageIdUtf8)) || messageIdUtf8
                     when the AMQP messageId is present
                   = 0x02
                     when it is missing
rawBodySha256      = 32-byte SHA-256 digest of the raw body bytes

rejectionKey = SHA-256(domain || principalComponent ||
                       messageIdComponent || rawBodySha256)
```

`uint32BE` is the unsigned 32-bit big-endian byte length of the UTF-8
encoding. The fixed domain separator and the explicit `0x01`/`0x02` tags are
part of the key. Arbitrary strings SHALL NOT be concatenated without a length
or an explicit tag. `reason` SHALL NOT be part of the key. The key SHALL be
stored in a 32-byte column with a unique constraint.

#### Scenario: Key uses the fixed domain separator

- **WHEN** a rejection key is computed
- **THEN** the byte string begins with the UTF-8 encoding of
  `audit-rejection:v1`
- **AND** the domain separator is not omitted, truncated or made configurable

#### Scenario: Length prefixes prevent ambiguity

- **WHEN** the principal or message ID contains bytes that resemble another
  field
- **THEN** the length prefix and tag still produce a distinct key
- **AND** unlabelled concatenation is never used

#### Scenario: Reason is not in the key

- **WHEN** the same delivery is classified with a different reason by a later
  software version
- **THEN** the rejection key is unchanged
- **AND** no second rejection row is created

#### Scenario: Distinct message IDs remain distinct

- **WHEN** two messages have the same trusted principal and identical raw body
  but different AMQP `messageId` values
- **THEN** their rejection keys differ
- **AND** both rejection rows are stored

#### Scenario: Same delivery is one key

- **WHEN** the same trusted principal, AMQP `messageId` and exact raw body are
  delivered repeatedly
- **THEN** every delivery computes the same `rejectionKey`

### Requirement: Idempotent rejection persistence

The rejection insert SHALL use
`INSERT ... ON CONFLICT ("rejectionKey") DO NOTHING`. When a row is returned,
the rejection is new and the row/byte budgets increment once. When no row is
returned, the service SHALL read the existing row by `rejectionKey`; only
after that durable row is confirmed may the delivery be acknowledged. A
duplicate rejection SHALL NOT increment the budget, SHALL NOT pause ingestion
and SHALL NOT create a second row.

#### Scenario: Same rejected delivery is stored once

- **WHEN** the same rejected AMQP delivery is redelivered after an
  acknowledgement failure
- **THEN** exactly one row exists for its `rejectionKey`
- **AND** the redelivery is acknowledged as an idempotent duplicate

#### Scenario: Duplicate rejection does not consume budget

- **WHEN** a duplicate rejection is absorbed
- **THEN** the row and byte budget counters do not increase a second time

#### Scenario: Duplicate acknowledgement requires confirmed row

- **WHEN** the insert conflicts and no row is returned
- **THEN** the service reads the existing row by `rejectionKey`
- **AND** acknowledges only after confirming the row exists

#### Scenario: Concurrent duplicate rejections store once

- **WHEN** two consumers race to insert the same `rejectionKey`
- **THEN** exactly one row is stored
- **AND** the loser confirms the existing row and acknowledges

#### Scenario: Missing message ID uses the content fallback

- **WHEN** the AMQP `messageId` is absent
- **THEN** the key uses the explicitly marked `0x02` content-level fallback
  based on the trusted principal and raw-body digest
- **AND** identical bodies from the same principal collapse to one row
- **AND** the service does not claim per-attempt accounting for the fallback

#### Scenario: Missing principal does not invent identity

- **WHEN** the broker-validated principal is absent
- **THEN** the key uses the explicitly marked `0x02` principal component
- **AND** the service does not derive a producer from an unvalidated value

#### Scenario: Missing principal and message ID use the content fallback

- **WHEN** both the broker-validated principal and the AMQP `messageId` are
  absent and the raw bodies are identical
- **THEN** the keys are identical and collapse to one rejection row
- **AND** the collapse can occur across different unattributed publishers
- **AND** the service does not claim attribution or per-attempt accounting for
  that fallback
- **AND** this is a documented residual, not a claim of same-producer collapse

### Requirement: Raw-body fingerprint handling

The rejection store SHALL retain `bodySha256` for evidence and idempotency,
but SHALL NOT store raw request bytes. Access to raw-body fingerprints SHALL
be restricted to ingestion and operations. They SHALL NOT be exposed through
the query API or application logs, and they SHALL NOT be described as a secret
or used as an authentication token.

#### Scenario: Raw bytes are never stored

- **WHEN** any rejection is stored
- **THEN** `bodySha256` and `bodySize` are present
- **AND** the raw body is absent from the database and logs

#### Scenario: Fingerprints are not exposed unnecessarily

- **WHEN** the query API or application logs are inspected
- **THEN** they do not return or log `bodySha256` or `rejectionKey`
- **AND** access to the rejection table remains restricted to ingestion and
  operations

### Requirement: Masked or hash-only payloads

A parseable rejected payload that is an object or array SHALL be stored only
after recursive deny-list masking and R-01 unresolved-identifier protection. A
scalar JSON body, an unparseable body, an oversized body or a too-deep body
SHALL store `redactedPayload = null` with metadata and SHA-256 only. Arbitrary
raw request bytes SHALL never be stored.

#### Scenario: Parseable object payload is masked

- **WHEN** a parseable object payload is rejected
- **THEN** every deny-list key at any depth is masked
- **AND** any unresolved actor identifier is masked

#### Scenario: Payload is retained only after parsing

- **WHEN** a delivery is rejected for missing identity or size before JSON
  parsing
- **THEN** `redactedPayload` is null
- **AND** only metadata, body size and SHA-256 are retained

#### Scenario: Scalar JSON body is hash-only

- **WHEN** a body parses to a string, number, boolean or null rather than an
  object or array
- **THEN** `redactedPayload` is null
- **AND** only metadata, body size and SHA-256 are retained

#### Scenario: Malformed body is hash-only

- **WHEN** a body cannot be parsed
- **THEN** `redactedPayload` is null
- **AND** `bodySha256` and `bodySize` identify it without retaining content

#### Scenario: Oversized body is hash-only

- **WHEN** a body exceeds the application size limit
- **THEN** `redactedPayload` is null
- **AND** the raw bytes are not written to the database or logs

#### Scenario: Too-deep body is hash-only

- **WHEN** a body exceeds the depth limit
- **THEN** `redactedPayload` is null
- **AND** only metadata and the digest are retained

### Requirement: Durable write precedes acknowledgement

The consumer SHALL acknowledge a rejected delivery only after a new
`ingestion_rejections` row commits, or after an existing row for the same
`rejectionKey` is confirmed. If the row cannot be durably written or confirmed,
the consumer SHALL NOT acknowledge or discard the delivery and SHALL enter the
pause procedure.

#### Scenario: New rejection commit allows acknowledgement

- **WHEN** a new rejection row commits
- **THEN** the delivery is acknowledged

#### Scenario: Duplicate rejection confirmation allows acknowledgement

- **WHEN** an existing rejection row is confirmed by `rejectionKey`
- **THEN** the delivery is acknowledged as an idempotent duplicate

#### Scenario: Database outage blocks acknowledgement

- **WHEN** PostgreSQL is unavailable while writing or confirming a rejection
- **THEN** the delivery is not acknowledged
- **AND** the message remains buffered in the ingest queue

#### Scenario: Disk or budget exhaustion blocks acknowledgement

- **WHEN** the rejection store cannot accept the row because of disk,
  tablespace or a hard budget
- **THEN** the delivery is not acknowledged
- **AND** the consumer pauses rather than dropping the message

### Requirement: Bounded rejection storage and global blast radius

The service SHALL enforce configurable development budgets for rejection rows,
raw rejected-body bytes and write rate, with alert thresholds below the hard
limits. The byte budget is separate from the row counter and does not measure
physical database storage footprint. Reaching a hard budget SHALL pause
ingestion. The budget SHALL increment only when a new rejection row is
inserted; duplicates SHALL NOT increment either counter.

#### Scenario: Writes below the budget succeed

- **WHEN** rejection volume is below the configured row and byte budgets
- **THEN** rejection rows are written normally

#### Scenario: Parseable rejection increments raw-body bytes

- **WHEN** a new parseable rejection row is stored
- **THEN** the byte counter increases by the original raw body length
- **AND** the row counter increases by one

#### Scenario: Hash-only rejection increments raw-body bytes

- **WHEN** a new hash-only rejection row is stored
- **THEN** the byte counter increases by the original raw body length
- **AND** no raw payload bytes are stored

#### Scenario: Hard budget pauses ingestion

- **WHEN** the configured hard rejection budget is reached
- **THEN** the consumer pauses without acknowledging
- **AND** messages remain in the broker

#### Scenario: Duplicate rejection does not inflate the budget

- **WHEN** a redelivery resolves to an existing rejection row
- **THEN** the row and byte budget counters are unchanged
- **AND** the duplicate is acknowledged after the existing row is confirmed

#### Scenario: One producer can pause all ingestion

- **WHEN** one producer floods invalid messages and exhausts the shared
  budget
- **THEN** ingestion pauses for every producer
- **AND** the service does not claim producer-level fault isolation

#### Scenario: Budget pressure is observable

- **WHEN** rejection volume grows toward the budget
- **THEN** the row and budget-ratio gauges and alert thresholds expose the
  pressure before the hard limit

#### Scenario: Write-rate pause is temporary

- **WHEN** the rejection write-rate token bucket is exhausted
- **THEN** the consumer waits for the next refill without acknowledging
- **AND** the rejection row/byte budget is not incremented by the wait
- **AND** ingestion resumes automatically after refill without operator
  action

#### Scenario: No production budget is invented

- **WHEN** the service starts with development values
- **THEN** the values are identifiable as development-only placeholders
- **AND** no production capacity or budget decision is claimed

### Requirement: Hard-budget recovery requires operator action

When the hard budget is reached, ingestion SHALL remain paused until an
operator raises the configured budget and recreates the consumer process, or a
future approved archival mechanism frees capacity. M2 SHALL NOT automatically
delete rejection rows, automatically increase the budget, auto-resume, or
expose a runtime budget-control API.

#### Scenario: No automatic recovery

- **WHEN** the hard budget is reached
- **THEN** the consumer remains paused
- **AND** no rejection row is deleted
- **AND** no budget value is automatically increased

#### Scenario: Startup recalculation keeps an exhausted consumer paused

- **WHEN** the consumer process is recreated with a budget that is still
  exhausted by existing rows or raw rejected-body bytes
- **THEN** startup recalculates the existing usage
- **AND** the consumer does not subscribe or acknowledge messages
- **AND** it remains paused for explicit operator action

#### Scenario: Raised budget permits resubscription and backlog drain

- **WHEN** an operator raises the configured budget and recreates the consumer
- **THEN** startup recalculates existing usage
- **AND** the consumer passively verifies topology, subscribes and drains the
  backlog without duplicating events or rejections

#### Scenario: M2 has no archival job

- **WHEN** the M2 ingestion slice runs
- **THEN** it writes and reads rejection rows only
- **AND** no archival or deletion job is executed

### Requirement: Retention boundary is explicit

Rejection rows SHALL be retained for the documented 90-day hot window
anchored on `receivedAt`, removed only by the future archival role. M2 SHALL
NOT implement deletion or archival, and the application role SHALL NOT have
`DELETE`.

#### Scenario: Application cannot delete rejections

- **WHEN** the application role attempts to delete a rejection row
- **THEN** PostgreSQL denies the operation

#### Scenario: Retention anchor is receipt time

- **WHEN** retention is evaluated in a later milestone
- **THEN** it uses `receivedAt`, not producer-controlled `occurredAt`
- **AND** the 90-day hot window remains the documented boundary
