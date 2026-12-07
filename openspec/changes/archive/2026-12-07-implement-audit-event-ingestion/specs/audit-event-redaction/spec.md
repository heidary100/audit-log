# Spec Delta: Audit Event Redaction

## Purpose

Defines the mandatory final redaction gate for accepted and rejected audit
payloads: key-based masking, path recording, unresolved-actor protection,
rejection-payload protection, the owner-approved R-05 hash semantics, and the
explicit limits of the policy.

## ADDED Requirements

### Requirement: Recursive key-based masking

The service SHALL recursively mask values in the free-form objects
`change.before`, `change.after`, `change.attempted` and `metadata` when an
object key matches the configured deny-list. Matching SHALL be
case-insensitive and ignore `_`, `-` and `.`. A matched value of any type
SHALL be replaced by `"[REDACTED]"`, keeping the key.

#### Scenario: Nested sensitive key is masked

- **WHEN** an accepted event contains `change.after.user.password` with a
  value
- **THEN** the stored value is `"[REDACTED]"`
- **AND** the key `password` remains present as evidence

#### Scenario: Case and separator variants are masked

- **WHEN** a key is `PassWord`, `pass-word`, `pass_word` or `pass.word`
- **THEN** it matches the deny-list and its value is masked

#### Scenario: Short and long deny-list terms match as configured

- **WHEN** a key contains a long term such as `token`, `secret`, `apikey`,
  `authorization`, `cookie`, `credential`, `privatekey`, `sessionid` or
  `refreshtoken`, or exactly equals a short term such as `pwd`, `otp`, `pin`
  or `cvv`
- **THEN** the value is masked

#### Scenario: Over-redaction is accepted

- **WHEN** an innocuous key contains a deny-list substring
- **THEN** the value is masked rather than risk exposing a secret

#### Scenario: Fixed contract fields are not key-masked

- **WHEN** a sensitive-looking value appears in a fixed contract field such
  as `actor.displayName`
- **THEN** key-based masking does not rewrite that field
- **AND** the field remains subject to its schema constraints

### Requirement: Redacted paths are recorded

Every masked or removed value SHALL be recorded as an RFC 6901 JSON Pointer
relative to the canonical event. The API envelope's `redactionApplied` SHALL
be true exactly when the path list is non-empty. Original values SHALL never
be stored or logged.

#### Scenario: Path list matches the masked values

- **WHEN** values at `/change/after/password` and `/metadata/token` are masked
- **THEN** `redactedPaths` contains exactly those two pointers

#### Scenario: No redaction means an empty path list

- **WHEN** no value matches the deny-list and no unresolved identifier is
  removed
- **THEN** `redactedPaths` is empty
- **AND** `redactionApplied` is false

#### Scenario: Original values are not retained

- **WHEN** a value is masked
- **THEN** the original value is absent from the stored event, the rejection
  payload and the logs

### Requirement: Unresolved actor identifier is not stored in plaintext

For `actor.type = UNRESOLVED`, the service SHALL remove `actor.identifier`
from the canonical event and record `/actor/identifier` in `redactedPaths`.
It SHALL NOT implement HMAC-based identifier storage while T5 is unsigned.
`USER` and `SERVICE` identifiers MAY remain plaintext.

#### Scenario: Unresolved identifier is removed

- **WHEN** an accepted event has `actor.type = UNRESOLVED` and an
  `actor.identifier`
- **THEN** the stored canonical event has no `actor.identifier`
- **AND** `/actor/identifier` appears in `redactedPaths`

#### Scenario: Established identity remains available

- **WHEN** an accepted event has `actor.type = USER` or `SERVICE` with an
  identifier
- **THEN** the identifier remains in the canonical event

#### Scenario: No HMAC is written

- **WHEN** an unresolved identifier is processed
- **THEN** no HMAC value or HMAC key is required, read or stored
- **AND** actor-identifier lookup for unresolved actors remains unavailable
  until T5 is decided

### Requirement: Rejected payload masking and R-01 protection

A parseable rejected payload SHALL undergo recursive deny-list masking before
storage. When `actor.type = UNRESOLVED`, or the type is missing/invalid so an
established `USER`/`SERVICE` cannot be determined, the service SHALL replace
`/actor/identifier` with `"[REDACTED]"`, including for rejected
AUTHENTICATION events (R-01). Unparseable, oversized or too-deep bodies SHALL
retain no payload.

#### Scenario: Rejected authentication payload masks the attempted identifier

- **WHEN** a parseable AUTHENTICATION payload is rejected and contains
  `actor.identifier` with a typed password
- **THEN** the stored `redactedPayload` does not contain the plaintext value
- **AND** the deny-list masking is also applied across the payload

#### Scenario: Indeterminate actor type is masked

- **WHEN** a parseable rejected payload has an `actor.identifier` and its
  `actor.type` is missing or invalid
- **THEN** the stored `redactedPayload` replaces `/actor/identifier` with
  `"[REDACTED]"`
- **AND** the service does not leave the identifier in plaintext because the
  type could not be established

#### Scenario: Rejected non-authentication unresolved identifier is protected

- **WHEN** any parseable rejected payload has `actor.type = UNRESOLVED` with
  an identifier
- **THEN** the stored payload does not contain the plaintext identifier

#### Scenario: Rejected payload without an unresolved actor is unchanged by R-01

- **WHEN** a parseable rejected payload has no unresolved actor identifier
- **THEN** R-01 masking adds no path
- **AND** the ordinary deny-list masking still applies

#### Scenario: Unparseable rejection keeps no payload

- **WHEN** a body is malformed, oversized or too deep
- **THEN** `redactedPayload` is null
- **AND** only safe metadata, byte size and SHA-256 are retained

### Requirement: R-01 labelled-actor residual

A payload labelled `USER` or `SERVICE` SHALL be treated as established and its
identifier SHALL NOT be masked. This is a documented R-01 residual; the
service SHALL NOT claim that every typed password is detected.

#### Scenario: Labelled identifier remains a documented residual

- **WHEN** a rejected payload labels a typed password as `USER` or `SERVICE`
- **THEN** `/actor/identifier` is not masked by R-01
- **AND** the residual is documented and not claimed as safe

### Requirement: R-05 approved hash equivalence

The content hash SHALL be computed after normalization, validation, redaction
and unresolved-identifier removal. Under the owner-approved R-05 decision for
M2/v1, differences exclusively in removed or masked values SHALL be treated
as equivalent, and the first successfully persisted event SHALL remain
authoritative.

#### Scenario: Masked-only difference is equivalent

- **WHEN** two deliveries differ only in a value that redaction masks
- **THEN** their canonical events and content hashes are identical
- **AND** the second delivery is treated as an idempotent duplicate
- **AND** the first successfully persisted event remains authoritative

#### Scenario: Removed unresolved identifier is equivalent

- **WHEN** two deliveries differ only in an unresolved actor identifier that
  is removed before hashing
- **THEN** their canonical events and content hashes are identical
- **AND** the second delivery is treated as an idempotent duplicate

### Requirement: R-05 residual is explicit

The service SHALL document that differences exclusively in removed or masked
values are not detectable. It SHALL also document that a deny-list change can
alter the hash of a redelivered original payload and produce a false conflict.
This SHALL NOT be described as approval for HMAC storage, T5, or a
post-commit durability guarantee.

#### Scenario: The residual is explicit

- **WHEN** the service documents its conflict-detection guarantee
- **THEN** it states that differences exclusively in removed or masked values
  are not detectable
- **AND** it states that a deny-list change can produce a false conflict for a
  redelivered original payload
- **AND** it does not claim HMAC storage, T5 approval or post-commit
  durability

### Requirement: No value scanning is claimed

Redaction SHALL match object keys only. The service SHALL NOT scan values,
free text or `error.message` for secrets, and SHALL NOT claim that a secret
under an innocuous key is detected.

#### Scenario: Secret under an innocuous key is not detected

- **WHEN** a password is placed under a key that is not on the deny-list,
  such as `metadata.authentication.username`
- **THEN** key-based redaction does not identify it
- **AND** the event is not described as value-scanned or guaranteed
  secret-free

#### Scenario: Secret inside free text is not detected

- **WHEN** a token appears inside `error.message`
- **THEN** key-based redaction does not alter the message
- **AND** producers remain responsible for sanitizing it

### Requirement: Redaction is mandatory and not switchable

Redaction SHALL run for every accepted event and every parseable rejected
payload. It SHALL NOT be disabled by an environment flag or configuration.
A redaction failure SHALL cause the delivery to be rejected or paused, never
stored unredacted.

#### Scenario: No disable switch exists

- **WHEN** the service configuration is inspected
- **THEN** there is no setting that disables key-based redaction

#### Scenario: Redaction failure does not persist plaintext

- **WHEN** the redaction step fails for a delivery
- **THEN** the event is not persisted with its original values
- **AND** the delivery is handled as a processing failure or outage
