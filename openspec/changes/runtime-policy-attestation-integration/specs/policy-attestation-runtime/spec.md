# Spec Delta

## Purpose

Defines how the reviewed Phase 1 policy-attestation protocol is operated at
runtime: a dedicated verifier, a fail-closed consumer startup gate, durable
consumer acceptance state, OS-level identity separation and the operational
boundaries required before production use.

## ADDED Requirements

### Requirement: Dedicated verifier runtime

A dedicated verifier process SHALL load the operator-only private key, initialize
the challenge/attestation store, durable sequence and exclusive lock, run the
Phase 1 verifier loop, expose bounded readiness/liveness and shut down
gracefully. The API and consumer SHALL NOT import or embed the verifier.

#### Scenario: Verifier starts with valid configuration

- **WHEN** the verifier has a valid private key, keyring, directories, sequence
  state and probe configuration
- **THEN** it acquires the lock and begins bounded iterations
- **AND** readiness reports the verifier as active

#### Scenario: Verifier cannot start safely

- **WHEN** the private key, sequence state, lock or required directory is
  missing, corrupt, loosened or concurrently held
- **THEN** startup fails closed
- **AND** it does not sign an attestation or reset the sequence

#### Scenario: Verifier is not embedded in the API or consumer

- **WHEN** the API and consumer entrypoints are inspected
- **THEN** neither imports nor starts the verifier
- **AND** the private key is available only to the verifier runtime

### Requirement: Consumer startup enforcement

The consumer SHALL create a challenge, wait for a verifier-signed **success**
attestation, verify signature, key, binding, expiry and sequence, and only then
start ingestion. A signed failure, invalid evidence, timeout or unavailable
verifier SHALL prevent startup. There SHALL be no unverified fallback or bypass.

#### Scenario: Verified success starts the consumer

- **WHEN** the consumer receives a valid success attestation bound to its
  challenge and instance
- **THEN** it persists the accepted sequence
- **AND** it starts ingestion

#### Scenario: Signed failure prevents startup

- **WHEN** the verifier signs a bounded failure such as a policy mismatch
- **THEN** the consumer does not start ingestion
- **AND** it exits or reports not-ready with the bounded reason

#### Scenario: Missing, invalid or expired evidence prevents startup

- **WHEN** the attestation is absent, has an invalid signature, is bound to a
  different challenge, is expired or replayed
- **THEN** the consumer does not start ingestion
- **AND** the failure is bounded and actionable

#### Scenario: No bypass

- **WHEN** a production configuration is used
- **THEN** there is no environment flag or fallback that starts ingestion
  without a verified success attestation

### Requirement: Durable consumer acceptance state

The consumer SHALL persist its last accepted sequence in a `0600` state file
using atomic writes, and SHALL fail closed on missing, corrupt, loosened or
non-monotonic state. It SHALL NOT silently reset the sequence.

#### Scenario: Sequence survives a consumer restart

- **WHEN** the consumer restarts after a successful attestation
- **THEN** it reads the durable last accepted sequence
- **AND** it rejects an attestation that does not advance it

#### Scenario: Corrupt acceptance state

- **WHEN** the consumer state file is missing, malformed, oversized or
  group/world accessible
- **THEN** the gate fails closed
- **AND** operator recovery is required before ingestion starts

#### Scenario: Replay is rejected

- **WHEN** an attestation sequence is not greater than the durable accepted
  sequence
- **THEN** the consumer rejects it
- **AND** it does not start ingestion

### Requirement: OS-level identity and directory separation

Phase 2 SHALL require distinct verifier and consumer operating-system
identities with operator-provisioned ownership/ACLs: the consumer writes
challenges and reads attestations; the verifier reads challenges and writes
attestations; the private key, sequence and lock are verifier-only; the
consumer acceptance state is consumer-only. Startup SHALL fail closed when the
required separation is absent. A same-uid development mode SHALL be explicit
and SHALL NOT be treated as production isolation.

#### Scenario: Distinct identities satisfy the boundary

- **WHEN** verifier and consumer run as distinct uids with the documented
  directory ownership/ACLs
- **THEN** each can perform only its permitted transport operations
- **AND** the consumer cannot read the private key or verifier state

#### Scenario: Same-uid production configuration is refused

- **WHEN** a production configuration uses the same uid for verifier and
  consumer, or the directory ownership/ACLs do not match the contract
- **THEN** the runtime fails closed
- **AND** it does not claim an OS-level boundary

#### Scenario: World-accessible transport directory is refused

- **WHEN** a challenge or attestation directory is group/world writable or
  owned by an unexpected identity
- **THEN** the verifier and consumer gate refuse to use it

### Requirement: External lock residual remediation

For production, the verifier lock SHALL be protected by OS-level identity and
permission separation such that a non-verifier uid cannot remove or replace it,
or by an equivalent OS advisory lock. The Phase 1 same-uid external
double-replacement residual SHALL NOT be accepted as a production guarantee.

#### Scenario: Non-verifier cannot replace the lock

- **WHEN** a non-verifier identity attempts to remove or replace the lock
- **THEN** the operating system denies the operation
- **AND** the active verifier remains the only cooperating owner

#### Scenario: Same-uid development mode is labelled

- **WHEN** the explicit same-uid development mode is used
- **THEN** the external double-replacement residual remains documented
- **AND** the mode cannot be enabled in a production configuration

### Requirement: Read-only policy probe and credential boundary

The verifier SHALL perform its own read-only policy observation through an
operator-controlled read-only management credential or equivalent read-only
source. It SHALL NOT create, update or delete policy or topology. The consumer
runtime SHALL receive no management credential and no private key.

#### Scenario: Verifier observes without mutation

- **WHEN** the verifier probes the effective policy
- **THEN** it performs only read operations
- **AND** a missing or mismatched policy becomes a bounded signed failure

#### Scenario: Consumer environment is sanitized

- **WHEN** the consumer gate starts the ingestion process
- **THEN** operator-only, management and private-key variables are removed
- **AND** the consumer cannot manage policy or read the signing key

### Requirement: Startup failure and operator remediation

Every gate failure SHALL prevent ingestion, report a bounded actionable reason,
and leave a clear operator remediation path. The service SHALL NOT report ready
while the gate is unresolved.

#### Scenario: Missing or mismatched policy

- **WHEN** the verifier observes a missing or mismatched policy
- **THEN** the consumer gate fails with an actionable error
- **AND** ingestion does not start

#### Scenario: Verifier unavailable or timed out

- **WHEN** no verified success arrives within the startup window
- **THEN** the gate fails closed
- **AND** readiness remains false

#### Scenario: Lock or sequence corruption

- **WHEN** the verifier cannot acquire the lock or read a valid sequence
- **THEN** it fails closed
- **AND** the consumer gate does not treat the absence of evidence as success

### Requirement: Startup-only enforcement scope

Phase 2 SHALL enforce policy attestation at consumer startup. Continuous
post-startup policy-drift enforcement SHALL be explicitly out of scope until a
separate approved decision and change.

#### Scenario: Consumer starts only after attestation

- **WHEN** the consumer starts
- **THEN** it completes the startup gate before opening ingestion
- **AND** it does not claim continuous enforcement afterward

#### Scenario: Post-startup drift is not claimed

- **WHEN** policy changes after a successful startup
- **THEN** Phase 2 does not claim detection or automatic stop
- **AND** the limitation is documented

### Requirement: Observability and bounded audit

Verifier and gate telemetry SHALL contain only bounded identifiers, results,
reasons and durations. It SHALL NOT contain credentials, private keys, policy
payloads, message bodies, personal data, exception text, stacks or tokens.
Readiness SHALL reflect verifier and gate state.

#### Scenario: Bounded audit on success and failure

- **WHEN** an attestation or gate failure is recorded
- **THEN** the record contains a bounded result/reason and duration
- **AND** no secret, key, payload or exception text is present

#### Scenario: Readiness reflects the gate

- **WHEN** the verifier or consumer gate is unhealthy
- **THEN** readiness is false
- **AND** ingestion is not reported ready

### Requirement: T14 and production authorization

The signing-key owner, custody, rotation authority, revocation, recovery and
production authorization SHALL remain the open `T14` owner decision. Phase 2
SHALL be limited to development/synthetic use until `T14` is decided and SHALL
NOT claim production readiness.

#### Scenario: Production is blocked until T14

- **WHEN** a production configuration is requested without a recorded T14
  decision
- **THEN** the runtime refuses production enablement
- **AND** it reports the unresolved owner decision

#### Scenario: Development use is explicit

- **WHEN** Phase 2 runs with a development key and synthetic data
- **THEN** the mode is explicit and labelled
- **AND** no production or sensitive-real-data claim is made

### Requirement: Compose and DevOps exclusion

This change SHALL NOT modify `infra/docker-compose.yml` or other DevOps-owned
deployment files. It SHALL document the runtime contract (commands, environment
names, paths, identities, mounts, health checks) for a separate DevOps change.

#### Scenario: No Compose change in this change

- **WHEN** the implementation diff is inspected
- **THEN** `infra/docker-compose.yml` and DevOps-owned files are unchanged
- **AND** the runtime contract is documented for handoff

#### Scenario: Deployment is not claimed complete

- **WHEN** the application code is implemented but DevOps wiring is absent
- **THEN** the change does not claim a deployed runtime gate
- **AND** a separate approved DevOps change is required

### Requirement: B1 separation and owner gate relationship

This change SHALL NOT complete, replace or close
`bounded-internal-consumer-failures` tasks 3.10, 5.5 or 5.6. The owner SHALL
decide whether the B1 one-shot management-API gate and the Phase 2 startup gate
run together or one becomes authoritative.

#### Scenario: B1 tasks remain open

- **WHEN** this change is implemented
- **THEN** B1 tasks 3.10, 5.5 and 5.6 remain unchecked
- **AND** no B1 owner acceptance is recorded

#### Scenario: Gate relationship is explicit

- **WHEN** both the B1 one-shot gate and the Phase 2 startup gate exist
- **THEN** their order and authority are documented
- **AND** the owner decision is recorded before deployment

### Requirement: Acceptance tests and Phase 1 preservation

Phase 2 SHALL include unit, filesystem-permission, disposable-broker and
end-to-end acceptance tests for success and failure paths, maintain the 100%
backend coverage gate, and use the Phase 1 protocol core without reopening or
rewriting it. A protocol-level defect requires a separate approved change.

#### Scenario: Success and failure paths are tested

- **WHEN** the acceptance suite runs
- **THEN** verified startup, signed failure, timeout, invalid evidence, replay,
  lock contention and sequence corruption are exercised
- **AND** required tests are not skipped

#### Scenario: Phase 1 files remain unchanged

- **WHEN** the Phase 2 implementation is reviewed
- **THEN** the Phase 1 protocol behavior is reused as reviewed
- **AND** any protocol change has separate owner approval
