# Spec Delta: Audit Event Validation

## Purpose

Defines the fail-closed validation pipeline for an ingested event: transport
limits, strict UTF-8 and JSON parsing, version and schema checks, semantic
rules, canonical forms, RFC 8785 canonicalization, and the order in which a
delivery is classified.

## ADDED Requirements

### Requirement: Payload size and depth limits

The service SHALL enforce a maximum body size of 65,536 bytes and a maximum
JSON nesting depth of 32 on the raw body before JSON parsing. The root
container is depth 1. Oversized or too-deep bodies SHALL be rejected, never
truncated. The broker SHALL enforce a 1 MiB maximum before delivery, so a
65,537-byte body still reaches application validation while a body above 1 MiB
does not.

#### Scenario: Body at the size limit is accepted

- **WHEN** a valid event body is exactly 65,536 bytes
- **THEN** it passes the transport limit and continues to parsing

#### Scenario: 65,537-byte body is rejected by the service

- **WHEN** a body is exactly 65,537 bytes, below the broker's 1 MiB maximum
- **THEN** the broker delivers it
- **THEN** the service rejects it as `PAYLOAD_TOO_LARGE`
- **AND** no event row is stored and no raw body is retained

#### Scenario: Body above 1 MiB is refused before delivery

- **WHEN** a body exceeds the broker's `max_message_size` of 1,048,576 bytes
- **THEN** the broker refuses the publish before consumer delivery
- **AND** the service does not receive, buffer or classify that body

#### Scenario: Nesting beyond the depth limit is rejected

- **WHEN** the raw body's nesting depth exceeds the configured limit
- **THEN** it is rejected as `NESTING_TOO_DEEP` before JSON parsing
- **AND** no event row is stored

#### Scenario: Limits are configurable but cannot disable validation

- **WHEN** the size or depth setting is changed
- **THEN** the service still rejects values above the effective limit
- **AND** `MAX_EVENT_PAYLOAD_BYTES` cannot exceed 65,536
- **AND** the depth limit remains an integer from 1 through 32
- **AND** `RABBITMQ_MAX_MESSAGE_SIZE` equals `1048576`
- **AND** startup fails if the effective broker maximum is not exactly the
  owner-approved 1 MiB value
- **AND** no configuration value permits truncation or unlimited depth

### Requirement: Strict JSON parsing

A body that is not valid JSON SHALL be rejected as `MALFORMED_JSON`. The
service SHALL use a strict JSON parser that preserves enough syntax
information to detect duplicate object keys before they are collapsed into an
ordinary JavaScript object. Plain `JSON.parse` SHALL NOT be used as the
duplicate-key validator.

#### Scenario: Malformed JSON

- **WHEN** a body cannot be parsed as JSON
- **THEN** it is rejected as `MALFORMED_JSON`
- **AND** only metadata and a SHA-256 digest are retained

#### Scenario: Invalid UTF-8 is malformed JSON

- **WHEN** a body is not valid UTF-8
- **THEN** it is rejected as `MALFORMED_JSON`
- **AND** the bytes are never decoded lossily and stored as an event

#### Scenario: Duplicate object key is rejected

- **WHEN** a body contains the same object key twice at any nesting level
- **THEN** it is rejected as `MALFORMED_JSON`
- **AND** no last-value-wins normalization is performed or stored

#### Scenario: Escaped duplicate key is rejected

- **WHEN** a body contains `"password"` and an escaped spelling that decodes
  to the same key in the same object
- **THEN** it is rejected as `MALFORMED_JSON`

### Requirement: Strict parse value domain

Before canonicalization the service SHALL reject lone surrogates in strings
or keys, non-finite numbers including `1e400`, and values that cannot be
represented as JSON. These failures SHALL be `MALFORMED_JSON`.

#### Scenario: Lone surrogate is rejected

- **WHEN** a body contains a lone UTF-16 surrogate in a string or object key
- **THEN** it is rejected as `MALFORMED_JSON`
- **AND** the value is never canonicalized or stored

#### Scenario: Non-finite numeric value is rejected

- **WHEN** a numeric literal parses to `Infinity`, `-Infinity` or `NaN`
- **THEN** it is rejected as `MALFORMED_JSON`
- **AND** it is never canonicalized as `null` or another value

#### Scenario: Numeric overflow is rejected

- **WHEN** a body contains a numeric literal such as `1e400`
- **THEN** it is rejected as `MALFORMED_JSON`
- **AND** the overflow is not silently normalized

### Requirement: Supported schema version

A body declaring an unsupported `schemaVersion` SHALL be rejected as
`UNSUPPORTED_SCHEMA_VERSION` before schema validation. Missing or non-string
versions SHALL be `SCHEMA_VIOLATION`; supported versions SHALL continue to
schema validation.

#### Scenario: Unsupported schema version

- **WHEN** a parsed body declares a `schemaVersion` outside the supported
  list
- **THEN** it is rejected as `UNSUPPORTED_SCHEMA_VERSION`
- **AND** it is never stored as a valid event

#### Scenario: Missing schema version is a schema violation

- **WHEN** a parsed body has no `schemaVersion`
- **THEN** it is rejected as `SCHEMA_VIOLATION`
- **AND** it is not reported as an unsupported version

#### Scenario: Non-string schema version is a schema violation

- **WHEN** a parsed body declares `schemaVersion` with a non-string value
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Supported schema version

- **WHEN** a parsed body declares `schemaVersion` `1.0`
- **THEN** it continues to strict JSON Schema validation

### Requirement: Strict JSON Schema validation

Every parsed event SHALL be validated against the canonical
`docs/schemas/event.v1.schema.json` with JSON Schema 2020-12 strict mode,
formats asserted and unknown properties rejected at every schema-constrained
level. The free-form `metadata` and `change.before/after/attempted` objects do
not set `additionalProperties: false`; their keys are accepted as data and
are subject to recursive deny-list masking, not schema rejection. A failure
SHALL be recorded as `SCHEMA_VIOLATION`.

#### Scenario: Contract-valid event passes

- **WHEN** a body satisfies every schema rule for its declared version
- **THEN** validation succeeds

#### Scenario: Canonical schema cannot be loaded

- **WHEN** the canonical event schema is missing or fails to compile at
  startup
- **THEN** startup fails with a clear configuration error
- **AND** the consumer does not start

#### Scenario: Unknown property is rejected at a schema-constrained level

- **WHEN** a body contains an unknown property at a schema-constrained level
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Free-form keys are data, not schema properties

- **WHEN** a body contains an arbitrary key inside `metadata`,
  `change.before`, `change.after` or `change.attempted`
- **THEN** the schema does not reject it as an unknown property
- **AND** the recursive deny-list masking still applies to that object

#### Scenario: Category and action mismatch is rejected

- **WHEN** an `ENTITY` event uses `LOGIN`, or an `AUTHENTICATION` event uses
  `CREATE`
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Successful event with an error is rejected

- **WHEN** an event has `outcome = SUCCESS` and a non-null `error`
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Unresolved actor with an ID is rejected

- **WHEN** `actor.type = UNRESOLVED` and `actor.id` is a non-null string
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Successful authentication with an unresolved actor is rejected

- **WHEN** a successful `AUTHENTICATION` event has `actor.type = UNRESOLVED`
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Overlong error message is rejected, not truncated

- **WHEN** `error.message` exceeds 1,000 characters
- **THEN** it is rejected as `SCHEMA_VIOLATION`
- **AND** the stored rejection does not contain a truncated message

### Requirement: Semantic and canonical-form rules

The service SHALL enforce semantic rules the schema cannot express:
`batch.sequence < batch.total`; all three batch fields present together; and
`occurredAt` normalized to UTC with microsecond precision. Identifiers SHALL
use the canonical lowercase UUID spelling.

#### Scenario: Sequence equal to total is rejected

- **WHEN** `batch.sequence` is equal to or greater than `batch.total`
- **THEN** it is rejected as `BATCH_SEQUENCE_OUT_OF_RANGE`

#### Scenario: Partial batch object is rejected

- **WHEN** a batch object omits `batchId`, `sequence` or `total`
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Non-canonical UUID is rejected

- **WHEN** an `eventId` or `batchId` uses uppercase, a `urn:uuid:` prefix or
  another non-canonical spelling
- **THEN** it is rejected as `SCHEMA_VIOLATION`

#### Scenario: Offset timestamp is normalized

- **WHEN** `occurredAt` carries a non-UTC offset such as `+03:30`
- **THEN** the stored canonical event contains the equivalent UTC timestamp
- **AND** sub-microsecond digits are dropped

#### Scenario: Fractional precision is canonicalized

- **WHEN** equivalent timestamps use `.1Z` and `.100000Z`
- **THEN** both are stored with exactly six fractional digits
- **AND** they produce the same canonical timestamp

#### Scenario: Sub-microsecond digits are truncated

- **WHEN** `occurredAt` carries `.123456789Z`
- **THEN** the stored timestamp ends in `.123456Z`
- **AND** no rounding changes the instant

#### Scenario: Sequence below total is accepted

- **WHEN** `batch.sequence` is a non-negative integer below `batch.total`
- **THEN** the semantic batch check passes

### Requirement: RFC 8785 canonicalization

The service SHALL canonicalize the validated event with the exact pinned
`canonicalize@5.1.0` package. It SHALL NOT implement a bespoke JCS
canonicalizer. At installation time the exact version, lockfile integrity,
Apache-2.0 license and available provenance evidence SHALL be verified.
Canonicalization SHALL apply RFC 8785 behavior for negative zero,
ECMAScript number serialization, UTF-16 object-key ordering and string
escaping.

#### Scenario: Negative zero is canonicalized

- **WHEN** a validated value is `-0`
- **THEN** the canonical form contains `0`

#### Scenario: Object keys use UTF-16 ordering

- **WHEN** the validated event contains keys with non-ASCII characters
- **THEN** the canonical form orders them by UTF-16 code units as RFC 8785
  requires

#### Scenario: Number serialization is ECMAScript-compatible

- **WHEN** the validated event contains finite numbers with fractional or
  exponent forms
- **THEN** the canonical form uses the ECMAScript number serialization
  required by RFC 8785

#### Scenario: Official RFC 8785 vectors pass

- **WHEN** the official RFC 8785 Appendix B vectors are executed
- **THEN** every vector produces the expected canonical output

#### Scenario: Project vectors cover boundaries

- **WHEN** the project canonicalization suite runs
- **THEN** it covers duplicate keys, Unicode, numeric boundaries, property
  ordering and malformed input
- **AND** it proves that invalid input is rejected before canonicalization

#### Scenario: Package provenance is verified

- **WHEN** the dependency is installed
- **THEN** the exact `canonicalize@5.1.0` version and lockfile integrity are
  verified
- **AND** the Apache-2.0 license and available provenance evidence are
  recorded
- **AND** no floating version or bespoke replacement is used

### Requirement: Validation detail is safe

Rejection details SHALL contain only sanitized validator output such as
paths and keywords. They SHALL NOT contain event values, raw bodies, tokens
or stack traces.

#### Scenario: Schema violation detail excludes values

- **WHEN** a schema violation occurs at `/change/after/password`
- **THEN** the rejection detail identifies the path and failing keyword
- **AND** it does not contain the submitted value

#### Scenario: Logs exclude payload values

- **WHEN** any validation failure is logged
- **THEN** the log contains identifiers, reason and path only
- **AND** no body, snapshot value or rejected payload is logged

### Requirement: Deterministic classification order

The service SHALL classify a delivery in the documented order: trusted
identity, body size, strict UTF-8/depth scan, strict JSON parse, supported
version, schema, semantic rules, source authorization, then normalization,
redaction and hashing. The first failing step SHALL determine the rejection
reason.

#### Scenario: Identity failure precedes body parsing

- **WHEN** a delivery has no trusted identity and also has malformed JSON
- **THEN** it is rejected as `MISSING_PRODUCER_IDENTITY`
- **AND** the body is not parsed

#### Scenario: Size failure precedes parsing

- **WHEN** a body is both oversized and malformed
- **THEN** it is rejected as `PAYLOAD_TOO_LARGE`

#### Scenario: Strict parse failure precedes version and schema

- **WHEN** a body has a duplicate key and also declares an unsupported
  version
- **THEN** it is rejected as `MALFORMED_JSON`
- **AND** canonicalization is never attempted

#### Scenario: Version failure precedes schema validation

- **WHEN** a body declares an unsupported version and also violates the
  schema
- **THEN** it is rejected as `UNSUPPORTED_SCHEMA_VERSION`

#### Scenario: Authorization follows schema and semantics

- **WHEN** a schema-valid event claims an unauthorized product
- **THEN** it is rejected as `PRODUCT_NOT_AUTHORIZED`
- **AND** it is not persisted as an event
