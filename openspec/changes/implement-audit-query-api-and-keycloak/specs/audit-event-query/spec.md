# Spec Delta: Audit Event Query

## Purpose

Provides authorized, read-only filtering, ordering and retrieval of stored audit
events, including gap-free incremental traversal and the canonical stored-event
envelope.

## ADDED Requirements

### Requirement: Read-only event endpoints

The service SHALL expose only `GET /v1/events` and
`GET /v1/events/{eventId}` for event reads. It SHALL NOT expose event creation,
update or deletion through the REST API; ingestion remains RabbitMQ-only.

#### Scenario: Search returns stored events

- **WHEN** an authorized client requests `GET /v1/events`
- **THEN** the service returns a page of stored events
- **AND** no audit or rejection row is created, updated or deleted

#### Scenario: Detail returns one event

- **WHEN** an authorized client requests `GET /v1/events/{eventId}` for a
  stored event
- **THEN** the service returns exactly one stored-event envelope

#### Scenario: REST ingestion is not exposed

- **WHEN** a client attempts to create, update or delete an event through the
  REST API
- **THEN** no event is written
- **AND** the service does not provide a REST ingestion endpoint

### Requirement: Stored-event envelope

Each returned event SHALL use the canonical stored-event envelope: `receivedAt`,
trusted `producerId`, `redactionApplied`, `redactedPaths` and canonical `event`.
The internal storage row id SHALL NOT be exposed.

#### Scenario: Envelope separates server metadata from the event

- **WHEN** an event is returned
- **THEN** `receivedAt` and `producerId` are present outside `event`
- **AND** `event` is the stored validated, UTC-normalized, redacted
  representation
- **AND** no internal row id or database column is exposed

#### Scenario: Public identifier is the event ID

- **WHEN** a caller inspects a returned event
- **THEN** the public identifier is the canonical `event.eventId`
- **AND** it is the same identifier accepted by the detail endpoint

### Requirement: Redaction metadata consistency

`redactionApplied` SHALL be true exactly when `redactedPaths` is non-empty.
`redactedPaths` SHALL contain only RFC 6901 JSON Pointers relative to `event`;
original values SHALL NOT be returned as paths.

#### Scenario: Redacted event reports its paths

- **WHEN** a stored event has one or more masked values
- **THEN** `redactionApplied` is true
- **AND** `redactedPaths` contains the corresponding pointers

#### Scenario: Unredacted event reports no paths

- **WHEN** a stored event has no masked values
- **THEN** `redactionApplied` is false
- **AND** `redactedPaths` is empty

#### Scenario: Paths never expose values

- **WHEN** a caller reads `redactedPaths`
- **THEN** every entry is a JSON Pointer
- **AND** no original secret, credential or masked value is present

### Requirement: AND filter semantics

All supplied filters SHALL be combined with logical AND: inclusive
`from`/`to` and `receivedFrom`/`receivedTo` bounds, `category`, `action`,
`outcome`, `producerId`, `sourceProduct`, `sourceEnvironment`, `actorType`,
`actorId`, `entityType`, `entityId`, `batchId`, `requestId` and
`correlationId`.

#### Scenario: Multiple filters intersect

- **WHEN** a caller supplies two or more matching filters
- **THEN** only events satisfying every filter are returned

#### Scenario: Time bounds are inclusive

- **WHEN** an event's `occurredAt` or `receivedAt` equals a supplied bound
- **THEN** the event is included for that bound

#### Scenario: Omitted filters do not restrict

- **WHEN** a caller omits a filter
- **THEN** that filter does not restrict the result

#### Scenario: Claimed source is a filter only

- **WHEN** a caller filters by `sourceProduct` or `sourceEnvironment`
- **THEN** the value matches the producer's recorded claim
- **AND** it does not grant or restrict authorization

#### Scenario: batchId spans producers when used alone

- **WHEN** a caller supplies `batchId` without `producerId`
- **THEN** events with that batch ID from all producers are eligible
- **AND** the filter is not an authorization boundary

#### Scenario: producerId narrows batchId

- **WHEN** a caller supplies both `batchId` and `producerId`
- **THEN** only that producer's events for the batch are returned

### Requirement: Identifier search deferred

`actorIdentifier` SHALL NOT be a v1 query parameter. No raw, plaintext or
keyed identifier lookup SHALL be performed. Identifier search SHALL require a
future T5-approved change covering HMAC storage, key management/rotation and
the contract.

#### Scenario: actorIdentifier is rejected as unknown

- **WHEN** a caller supplies `actorIdentifier`
- **THEN** the service returns 400 as an unknown parameter
- **AND** no identifier lookup is performed

#### Scenario: Stored identifier is not searchable

- **WHEN** an event contains a `USER` or `SERVICE` actor identifier
- **THEN** no v1 query parameter matches that identifier
- **AND** actor type/id filters remain available

#### Scenario: No raw or keyed identifier lookup

- **WHEN** an `UNRESOLVED` actor identifier was removed at ingestion
- **THEN** no plaintext or HMAC identifier is stored or matched
- **AND** the future T5-approved change is required before lookup is claimed

### Requirement: Two orderings

`occurredAt.desc` SHALL be the default and SHALL order by `occurredAt`
descending, then internal id descending. `receivedAt.asc` SHALL order by
`receivedAt` ascending, then internal id ascending.

#### Scenario: Default ordering is occurredAt descending

- **WHEN** a caller omits `order`
- **THEN** results are ordered by `occurredAt` descending
- **AND** equal timestamps are ordered by internal id descending

#### Scenario: Incremental ordering is receivedAt ascending

- **WHEN** a caller supplies `order=receivedAt.asc`
- **THEN** results are ordered by `receivedAt` ascending
- **AND** equal receipt times are ordered by internal id ascending

#### Scenario: Ordering is deterministic

- **WHEN** two events share the same ordering timestamp
- **THEN** the internal id tie-breaker produces a stable order across pages

### Requirement: Visibility horizon

In `receivedAt.asc`, the service SHALL return only rows with `receivedAt` at or
before the database request time minus `INGEST_VISIBILITY_LAG_SECONDS`. Startup
SHALL fail unless the lag is a positive integer strictly greater than the
configured maximum ingestion transaction duration.

#### Scenario: New rows are hidden until the horizon passes

- **WHEN** a row's `receivedAt` is newer than the visibility horizon
- **THEN** `receivedAt.asc` does not return it

#### Scenario: Horizon boundary is inclusive

- **WHEN** a row's `receivedAt` equals the visibility horizon
- **THEN** `receivedAt.asc` is eligible to return it

#### Scenario: Invalid lag fails startup

- **WHEN** the lag is missing, non-integer, non-positive or not strictly
  greater than the transaction duration
- **THEN** startup fails with a clear configuration error

#### Scenario: Concurrent commit cannot fall behind a cursor

- **WHEN** an ingestion transaction remains open while a reader advances
  `receivedAt.asc`
- **AND** the transaction commits within the enforced duration
- **THEN** a later poll after the horizon passes its event returns that event
  exactly once

### Requirement: Transaction duration bound

The service SHALL enforce a non-zero PostgreSQL `transaction_timeout` on every
runtime database connection. Startup SHALL fail when the setting is missing,
empty, unparsable, disabled or greater than `INGEST_TRANSACTION_TIMEOUT_MS`.

#### Scenario: Disabled timeout fails startup

- **WHEN** PostgreSQL reports `transaction_timeout = 0`
- **THEN** startup fails with a clear configuration error

#### Scenario: Timeout above the configured maximum fails startup

- **WHEN** PostgreSQL reports a `transaction_timeout` greater than the
  configured maximum
- **THEN** startup fails with a clear configuration error

#### Scenario: Missing or unparsable timeout fails startup

- **WHEN** `SHOW transaction_timeout` is missing, empty or unparsable
- **THEN** startup fails with a clear configuration error

#### Scenario: Ingestion transaction exceeding the bound fails safely

- **WHEN** an ingestion transaction exceeds `transaction_timeout`
- **THEN** PostgreSQL aborts it
- **AND** the consumer does not acknowledge the delivery
- **AND** no partial event or rejection row commits
- **AND** the message remains available for redelivery

#### Scenario: Runtime connections inherit the bound

- **WHEN** the API and ingestion consumer connect as `audit_app`
- **THEN** each connection reports a non-zero `transaction_timeout` no greater
  than the configured maximum

### Requirement: Cursor pagination

The service SHALL use an opaque, versioned cursor bound to the ordering and a
fingerprint of the filters it was issued for. A malformed, expired, tampered
or query-mismatched cursor SHALL return 400. `limit` SHALL be 1–200 with a
default of 50, and `nextCursor` SHALL be null on the last page.

#### Scenario: A cursor walk returns a stable result set once

- **WHEN** a caller follows `nextCursor` until it is null on a stable result
  set
- **THEN** every matching event is returned exactly once
- **AND** no event is duplicated or skipped

#### Scenario: Late arrivals can be behind an occurredAt cursor

- **WHEN** `occurredAt.desc` is used and an event arrives with an older
  `occurredAt` after the reader has advanced
- **THEN** a later page is not guaranteed to include that event
- **AND** callers use `receivedAt.asc` for incremental traversal

#### Scenario: Last page has no cursor

- **WHEN** the final page is returned
- **THEN** `nextCursor` is null

#### Scenario: Cursor is bound to its query

- **WHEN** a cursor is reused with a different ordering or filter set
- **THEN** the service returns 400

#### Scenario: Limit bounds are enforced

- **WHEN** a caller supplies a limit below 1 or above 200
- **THEN** the service returns 400
- **AND** an omitted limit uses 50

### Requirement: Cursor signing and expiry

The cursor SHALL be versioned and signed with HMAC-SHA256. It SHALL carry a key
identifier, ordering, keyed filter fingerprint, exact sort timestamp, public
`eventId` anchor, issue time and expiry. Verification SHALL be constant-time.

#### Scenario: Valid signed cursor is accepted

- **WHEN** a caller presents an unexpired cursor signed by the active key
- **THEN** the next page is returned

#### Scenario: Tampered cursor is rejected

- **WHEN** the payload or signature is modified
- **THEN** the service returns 400
- **AND** no query is executed with the altered cursor

#### Scenario: Expired cursor is rejected

- **WHEN** the cursor's expiry has passed
- **THEN** the service returns 400

#### Scenario: Unknown key identifier is rejected

- **WHEN** the cursor names a key identifier that is neither active nor the
  configured previous key
- **THEN** the service returns 400

#### Scenario: Previous key is accepted during rotation

- **WHEN** the previous key is configured and an unexpired cursor names it
- **THEN** the cursor is accepted
- **AND** new cursors are signed with the active key

#### Scenario: Missing or invalid signing key fails startup

- **WHEN** `AUDIT_CURSOR_HMAC_KEY` is missing, shorter than 32 decoded bytes or
  invalid
- **THEN** startup fails with a clear configuration error
- **AND** no fallback key is generated

#### Scenario: Key encoding and rotation are strict

- **WHEN** a key uses non-canonical base64, a 32-character base64 value decodes
  to fewer than 32 bytes, active/previous key material or IDs are not distinct,
  or the previous key lacks a matching ID
- **THEN** startup fails with a clear configuration error

#### Scenario: Invalid cursor TTL fails startup

- **WHEN** `AUDIT_CURSOR_TTL_SECONDS` is missing, non-integer, zero, negative
  or above its configured upper bound
- **THEN** startup fails with a clear configuration error

#### Scenario: Issued cursor stays within the contract limit

- **WHEN** the largest allowed key identifier and maximal filter values are
  used
- **THEN** `nextCursor` is at most 512 characters
- **AND** both ordering modes satisfy the same limit

#### Scenario: Both orderings use the same cursor semantics

- **WHEN** either `occurredAt.desc` or `receivedAt.asc` issues a cursor
- **THEN** the same versioning, signing, TTL, binding and rotation rules apply

#### Scenario: Cursor contains no internal row id

- **WHEN** a cursor is decoded
- **THEN** it contains the public `eventId` anchor and sort values
- **AND** it does not contain the internal storage row id

### Requirement: Event response conformance

`GET /v1/events` SHALL return an `EventPage` with `items` and `nextCursor`;
`GET /v1/events/{eventId}` SHALL return a `StoredEvent`. Both SHALL validate
against the canonical OpenAPI schemas.

#### Scenario: Page conforms to the contract

- **WHEN** a list response is produced
- **THEN** it contains `items` and `nextCursor`
- **AND** it validates against the canonical `EventPage` schema

#### Scenario: Envelope conforms to the contract

- **WHEN** a detail response is produced
- **THEN** it validates against the canonical `StoredEvent` schema

### Requirement: Single-event lookup

`GET /v1/events/{eventId}` SHALL accept only a canonical lowercase UUID and
SHALL return 200 with the envelope when the event exists in hot storage, 400
for a malformed identifier, and 404 when it does not exist in hot storage.

#### Scenario: Stored event is returned

- **WHEN** the canonical `eventId` exists in hot storage
- **THEN** the service returns 200 with the stored-event envelope

#### Scenario: Malformed event ID is rejected

- **WHEN** the path identifier is not a canonical lowercase UUID
- **THEN** the service returns 400

#### Scenario: Unknown event is not found

- **WHEN** the canonical `eventId` does not exist in hot storage
- **THEN** the service returns 404

#### Scenario: Archived events are not searched

- **WHEN** an event exists only in archive storage
- **THEN** the hot-storage query does not return it
- **AND** no archive search is performed (T3 open)

### Requirement: Parameter validation

Every query and path parameter SHALL be validated against the canonical OpenAPI
contract. Invalid enum values, timestamps, UUIDs, integers, lengths or cursor
values, and unknown, repeated or empty parameters, SHALL return 400 before any
database query.

#### Scenario: Invalid enum is rejected

- **WHEN** `category`, `action`, `outcome`, `actorType`, `order` or another
  enum parameter has an unsupported value
- **THEN** the service returns 400

#### Scenario: Invalid timestamp is rejected

- **WHEN** a time filter is not an RFC 3339 timestamp accepted by the contract
- **THEN** the service returns 400

#### Scenario: Invalid UUID is rejected

- **WHEN** `batchId` or the detail path is not a canonical lowercase UUID
- **THEN** the service returns 400

#### Scenario: Invalid text length is rejected

- **WHEN** a text filter exceeds its canonical maximum length
- **THEN** the service returns 400

#### Scenario: Unknown parameter is rejected

- **WHEN** a query includes a parameter not declared by the contract
- **THEN** the service returns 400

#### Scenario: Repeated parameter is rejected

- **WHEN** a query repeats a parameter
- **THEN** the service returns 400

#### Scenario: Empty value is rejected

- **WHEN** a query supplies an empty value for a parameter
- **THEN** the service returns 400

#### Scenario: Cursor length is bounded

- **WHEN** `cursor` is empty or exceeds 512 characters
- **THEN** the service returns 400

### Requirement: Problem-detail errors

Error responses SHALL use `application/problem+json` with `title`, `status` and
a sanitized `detail`, without tokens, stack traces, payloads, SQL or table
names. Request-validation failures SHALL NOT use 422.

#### Scenario: Bad request uses problem details

- **WHEN** a request is invalid
- **THEN** the response media type is `application/problem+json`
- **AND** the body contains a sanitized problem document

#### Scenario: Validation errors are 400

- **WHEN** a GET parameter fails validation
- **THEN** the status is 400
- **AND** the service does not return 422

#### Scenario: Unexpected failures are sanitized

- **WHEN** an unexpected dependency or internal error occurs
- **THEN** the service returns a 5xx problem document
- **AND** the body exposes no stack trace, SQL, token or stored value

#### Scenario: Unknown /v1 path is authenticated and problem-shaped

- **WHEN** `/v1`, `/v1/` or `/v1/unknown` is requested without a token
- **THEN** the service returns 401
- **AND** when authenticated, the service returns a 404 problem document

#### Scenario: Unauthenticated unsupported method is 401

- **WHEN** an unauthenticated caller uses an unsupported method on a known
  `/v1` path
- **THEN** the service returns 401
- **AND** authentication precedes method handling

#### Scenario: Unsupported method is problem-shaped

- **WHEN** an authorized caller requests a known `/v1` path with an unsupported
  method
- **THEN** the service returns a 405 problem document
- **AND** the response includes `Allow: GET`

### Requirement: Response caching and headers

`/v1` responses SHALL include `Cache-Control: no-store`,
`X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. ETag
SHALL be disabled for `/v1`. HSTS SHALL be emitted only when `ENABLE_HSTS` is
explicitly enabled for a TLS-terminated deployment, host-wide on all HTTPS
responses; it SHALL never be emitted on development HTTP. A production
TLS-terminated deployment SHALL set `ENABLE_HSTS=true` or explicitly document
that the TLS-terminating proxy owns HSTS.

#### Scenario: Sensitive responses are not cached

- **WHEN** a `/v1` response is returned
- **THEN** it includes `Cache-Control: no-store`
- **AND** it includes `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: no-referrer`

#### Scenario: ETag is absent

- **WHEN** a `/v1` response is returned
- **THEN** it has no ETag header

#### Scenario: HSTS is enabled with TLS

- **WHEN** `ENABLE_HSTS` is explicitly enabled for a TLS-terminated deployment
- **THEN** all HTTPS responses include the configured HSTS header
- **AND** HSTS is never emitted on development HTTP

#### Scenario: HSTS is never emitted over HTTP

- **WHEN** `ENABLE_HSTS` is true but the request is HTTP
- **THEN** no HSTS header is emitted

### Requirement: Configured request throttling

The service SHALL enforce a configurable per-key fixed-window request rate and
SHALL return 429 with `Retry-After` as a non-negative integer number of seconds
when a caller exceeds it. The throttle runs before authentication; below the
limit a missing token returns 401. This is best-effort under key-cap eviction
and many-address floods; no edge or distributed guarantee is claimed.
Development values SHALL be explicit; production values remain T9.

#### Scenario: Requests within the limit succeed

- **WHEN** a caller stays within the configured request rate
- **THEN** the request is processed normally

#### Scenario: Exceeding the limit is rejected

- **WHEN** a caller exceeds the configured request rate
- **THEN** the service returns 429
- **AND** the response includes an integer `Retry-After` in seconds

#### Scenario: Throttle precedes authentication for abusive traffic

- **WHEN** an unauthenticated caller exceeds the configured request rate
- **THEN** the service returns 429 before token validation
- **AND** a missing-token request below the limit returns 401

### Requirement: Query observability

The service SHALL expose query count, duration and outcome metrics and SHALL
log no bearer tokens, stored event bodies, redacted values, batch payloads or
database statements.

#### Scenario: Query metrics are emitted

- **WHEN** an event or batch query completes
- **THEN** its count, duration and outcome are observable through metrics

#### Scenario: Sensitive data is not logged

- **WHEN** a query succeeds or fails
- **THEN** logs exclude the bearer token, event bodies, redacted values and
  database statements

### Requirement: Hot-storage reads only

Event queries SHALL read only the hot `audit_events` projection. They SHALL NOT
insert, update or delete audit or rejection rows, and SHALL NOT return
producer-supplied content that was removed during ingestion.

#### Scenario: A read is not a write

- **WHEN** a caller performs any number of event queries
- **THEN** audit-event and rejection row counts are unchanged

#### Scenario: Removed values stay removed

- **WHEN** a value was masked or removed before storage
- **THEN** the query response contains only the stored representation
- **AND** never the original producer value
