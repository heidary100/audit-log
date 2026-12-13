# Spec Delta

## Purpose

Defines the consumer policy challenge and verifier-signed attestation protocol
used to provide point-in-time evidence that a consumer’s broker policy matches
the operator’s expectation, without giving the consumer management credentials.

## ADDED Requirements

### Requirement: Challenge creation and validation

A consumer SHALL create a short-lived canonical policy challenge identified by
a UUID and a 256-bit CSPRNG nonce. The challenge SHALL declare the schema,
consumer instance, replica, expected binding, issue time and expiry. It does not
carry a key identifier. Unknown fields, malformed values, invalid identifiers,
Unicode format/bidi controls in binding text, documents over 8 KiB and lifetimes
beyond the configured maximum SHALL be rejected.

#### Scenario: Valid challenge

- **WHEN** a consumer creates a challenge with a 32-byte nonce and a 120-second
  lifetime
- **THEN** the challenge is serialized as canonical JSON
- **AND** it validates with its declared schema and expected binding

#### Scenario: Malformed or unknown challenge fields

- **WHEN** a challenge contains an unknown field, a missing required field, a
  malformed UUID, or a non-canonical timestamp
- **THEN** validation fails closed
- **AND** the document is not accepted as a challenge

#### Scenario: Oversized challenge

- **WHEN** a challenge document exceeds 8 KiB before parsing
- **THEN** validation fails closed without parsing the document

#### Scenario: Excessive challenge lifetime

- **WHEN** a challenge declares an expiry beyond the configured maximum
  lifetime
- **THEN** validation fails closed
- **AND** the challenge is not processed

### Requirement: Verifier-authoritative policy observation

The verifier SHALL determine the expected environment, broker cluster, vhost,
queue and policy fingerprint from its own configuration and its own read-only
observation. A challenge SHALL NOT select, widen or replace that expectation.
Every processed challenge SHALL produce a signed success or signed bounded
failure.

#### Scenario: Challenge tries to select a different policy

- **WHEN** the challenge’s expected binding differs from the verifier
  configuration
- **THEN** the verifier does not adopt the challenge binding
- **AND** it signs a bounded failure bound to the challenge
- **AND** the failure verifies against the challenge and the public keyring

#### Scenario: Observation matches the verifier expectation

- **WHEN** the read-only observation returns the configured binding
- **THEN** the verifier signs a success attestation containing the observed
  binding

#### Scenario: Observation differs from the verifier expectation

- **WHEN** the read-only observation returns a different binding, a missing
  policy or a different fingerprint
- **THEN** the verifier signs the corresponding bounded failure
- **AND** it does not claim success

#### Scenario: Observation is unavailable or times out

- **WHEN** the read-only observation throws a bounded probe failure or exceeds
  the verification timeout
- **THEN** the verifier signs the corresponding bounded failure
- **AND** an unexpected exception is reduced to a bounded failure code

### Requirement: Signature and document integrity

Each attestation SHALL be canonical JSON signed with the verifier’s Ed25519
private key over every unsigned field. Verification SHALL reject documents over
8 KiB, invalid schemas, unknown fields, invalid signatures, key identifiers
absent from the supplied keyring, malformed Base64URL and any field tampering.

#### Scenario: Valid attestation verifies

- **WHEN** a verifier signs a success or bounded failure and the consumer
  verifies it with the matching public keyring and challenge
- **THEN** the signature is valid
- **AND** the result and reason are returned as signed

#### Scenario: Signed field is tampered with

- **WHEN** any signed field is changed after signing
- **THEN** Ed25519 verification fails
- **AND** the attestation is rejected

#### Scenario: Untrusted key identifier

- **WHEN** an attestation names a key identifier that is not in the supplied
  keyring
- **THEN** verification fails closed
- **AND** no result is accepted

#### Scenario: Oversized or malformed attestation

- **WHEN** an attestation exceeds 8 KiB, is not valid JSON or has an unexpected
  shape
- **THEN** verification fails closed without accepting any field

### Requirement: Binding, replay and expiry

Verification SHALL bind the attestation to the challenge identifier, nonce,
consumer instance, replica and expected binding. It SHALL reject expired or
future-dated documents beyond the clock skew, attestations issued after
challenge expiry, sequences not greater than the caller’s durable last accepted
sequence, and invalid sequence inputs. Accepted freshness SHALL be tracked from
the signed expiry using a monotonic clock.

#### Scenario: Attestation is bound to a different challenge

- **WHEN** the challenge identifier, nonce, instance, replica or expected
  binding differs
- **THEN** verification fails closed with a binding error

#### Scenario: Challenge or attestation has expired

- **WHEN** the challenge or attestation expiry is at or before the verification
  time
- **THEN** verification fails closed
- **AND** the result is not accepted

#### Scenario: Timestamp is outside the clock skew

- **WHEN** an issue time is in the future beyond the allowed clock skew, or an
  attestation is issued after the challenge expiry
- **THEN** verification fails closed with a timestamp error

#### Scenario: Sequence replay or invalid sequence input

- **WHEN** the sequence is not greater than the last accepted sequence, or the
  last accepted sequence is not a non-negative safe integer
- **THEN** verification fails closed
- **AND** the attestation is not accepted

#### Scenario: Wall-clock rollback after acceptance

- **WHEN** an attestation is accepted and the wall clock is later moved
  backwards
- **THEN** the monotonic freshness deadline derived from the signed expiry is
  unchanged
- **AND** validity is not extended

### Requirement: Consumer freshness handoff

A consumer startup helper SHALL require a caller-supplied monotonic expiry
tracker, update it only on an accepted success, and leave post-startup freshness
with the caller.

#### Scenario: Tracker cannot be omitted

- **WHEN** the helper is called without an expiry tracker
- **THEN** it fails closed
- **AND** a successful verification updates the supplied tracker

### Requirement: Key custody and rotation

The Ed25519 private key SHALL be readable only by the verifier from a regular
non-symlink file with mode 0400 or 0600. Consumers SHALL receive only a public
keyring. The keyring SHALL reject private-key material and non-Ed25519 keys.
Multiple key identifiers SHALL coexist for rotation; an unknown or removed
identifier SHALL fail closed. Key owner, custody, revocation and recovery
SHALL remain an open owner decision.

#### Scenario: Private key file modes

- **WHEN** the private key file has mode 0400 or 0600 and is a regular
  non-symlink file
- **THEN** it loads as an Ed25519 private key
- **AND** any other mode, a symlink, an oversized file or a non-Ed25519 key is
  rejected

#### Scenario: Public keyring contains private material

- **WHEN** a keyring entry contains a private-key PEM
- **THEN** loading fails closed
- **AND** no private key is exposed to the consumer

#### Scenario: Key rotation

- **WHEN** the keyring contains old and new public keys and an attestation
  names either key identifier
- **THEN** both verify while trusted
- **AND** an attestation naming a removed identifier fails closed

#### Scenario: Private key is absent from runtime configuration

- **WHEN** the consumer, API, Compose environment and repository are inspected
- **THEN** they contain no policy-attestation private key
- **AND** only the verifier secret-file boundary provides it

### Requirement: Filesystem transport and bounded storage

Challenge and attestation directories SHALL be separate, resolved without
symlink traversal, and protected by modes and ownership. Documents SHALL be
installed atomically with file and directory durability. Each iteration SHALL
run bounded cleanup that reclaims expired/invalid documents, empty directories
and non-file entries without following symlinks; non-empty directories require
operator action. Per-instance and global bounds SHALL limit cooperating writers.

#### Scenario: Atomic document installation

- **WHEN** a challenge or attestation is written
- **THEN** a temporary file is fsynced and installed atomically
- **AND** a failed or colliding write leaves no partial document

#### Scenario: Existing directory is world-writable

- **WHEN** a pre-existing challenge or attestation directory has group or world
  permissions, or is not owned by the expected identity
- **THEN** initialization fails closed
- **AND** the verifier does not use that directory

#### Scenario: Hostile challenge entry

- **WHEN** the challenge directory contains a symlink, an oversized document or
  a malformed document
- **THEN** listing skips that entry without blocking valid challenges
- **AND** cleanup removes the hostile entry after its orphan age without
  following the symlink

#### Scenario: Attestation directory reaches its bound

- **WHEN** the attestation directory reaches its file bound
- **THEN** the verifier reclaims expired attestations before failing
- **AND** sustained operation does not permanently wedge on a full directory

#### Scenario: Concurrent or repeated writes

- **WHEN** cooperating writers exceed the per-instance or global bound
- **THEN** further writes are rejected with a bounded error
- **AND** the rate-limiter state is itself bounded

#### Scenario: Path traversal or symlinked parent

- **WHEN** a document path contains traversal or a parent path resolves through
  a symlink outside the configured directory
- **THEN** the store rejects the operation
- **AND** it does not read or write outside the configured directory

### Requirement: Single-active verifier and durable sequence

Only one cooperating verifier SHALL be active for a sequence store; an external
same-uid double-insertion is an accepted Phase 1 residual requiring OS-level
isolation. The verifier SHALL hold an ownership-tokened exclusive lock and
allocate a durable monotonic sequence before signing. Missing, corrupt,
loosened-mode, concurrently held or regressed state SHALL fail closed without
silent reset. Shutdown SHALL wait for in-flight work and allocation before
releasing the lock.

#### Scenario: Second verifier starts while the lock is held

- **WHEN** a second verifier starts against a held lock
- **THEN** startup fails closed with a lock error
- **AND** it does not allocate a sequence or sign an attestation

#### Scenario: Sequence state is missing or corrupt

- **WHEN** the sequence file is missing, malformed, oversized, loosened-mode or
  not a safe integer
- **THEN** startup or allocation fails closed
- **AND** the sequence is not silently reset

#### Scenario: Shutdown during an in-flight iteration

- **WHEN** shutdown begins while a read-only observation or sequence allocation
  is in flight
- **THEN** shutdown waits for that work and its durable write to finish
- **AND** only then releases the lock
- **AND** the next verifier observes a higher sequence with no duplicate

#### Scenario: Lock release after external replacement

- **WHEN** the lock file was removed or replaced by another verifier
- **THEN** the original verifier does not delete the replacement lock
- **AND** release tolerates an already-absent lock

#### Scenario: External double replacement

- **WHEN** an external same-uid actor removes the lock and inserts two
  successors around the release rename
- **THEN** single-active is guaranteed only for cooperating verifiers
- **AND** the implementation preserves one recoverable replacement without
  claiming to restore the first successor
- **AND** real isolation requiring OS-level protection remains a Phase 1
  residual

### Requirement: Bounded failures and audit records

Failure reasons SHALL be a fixed, bounded set and every declared code SHALL be
reachable and tested. Audit and status records SHALL contain only identifiers,
sequence, result or reason and duration; they SHALL NOT contain credentials,
policy payloads, message bodies, personal data, exception text, stacks or
tokens. The protocol core SHALL remain unwired from consumer, API and Compose in
Phase 1.

#### Scenario: Every declared failure code is produced

- **WHEN** the verifier encounters a binding mismatch, missing policy, policy
  mismatch, fingerprint mismatch, broker-unreachable probe, verification
  timeout or unexpected probe error
- **THEN** it signs the corresponding bounded failure
- **AND** the code is covered by a behavioral test

#### Scenario: Probe exception is not leaked

- **WHEN** the read-only probe throws an exception containing sensitive text
- **THEN** the audit record contains only the bounded failure code
- **AND** the exception text, stack and payload are not recorded

#### Scenario: No runtime integration in Phase 1

- **WHEN** the API, consumer and Compose entrypoints are inspected
- **THEN** none imports or starts the policy verifier
- **AND** `consumer:start` is unchanged
- **AND** runtime integration requires a separate approved change

#### Scenario: Documented limitations

- **WHEN** the protocol documentation is reviewed
- **THEN** it states that signing does not protect a fully compromised consumer
  holding direct broker credentials
- **AND** it states that directory separation requires distinct operating-system
  identities
- **AND** it states that flooding bounds protect against cooperating or
  accidental writers, not a hostile writer with directory access
- **AND** it makes no exactly-once, producer fault-isolation or post-commit
  durability claim

### Requirement: Canonical protocol schema

The challenge and attestation document shapes SHALL have a canonical JSON
Schema under `docs/schemas/`. Runtime validators and contract tests SHALL
conform to it, and no duplicate editable schema copy SHALL be introduced.

#### Scenario: Valid documents conform to the canonical schema

- **WHEN** a valid challenge or attestation is generated
- **THEN** it validates against the canonical JSON Schema
- **AND** the runtime validator accepts the same document

#### Scenario: Invalid documents fail both contracts

- **WHEN** a document has an unknown field, a missing required field, an
  invalid type or an invalid enum value
- **THEN** both the canonical schema and the runtime validator reject it
- **AND** the test suite proves the two contracts agree
