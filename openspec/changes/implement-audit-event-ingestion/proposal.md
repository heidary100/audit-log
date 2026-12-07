# Proposal: Implement Audit Event Ingestion (M2)

## Why

The M1 foundation is accepted
(`docs/reviews/m1-foundation-acceptance-2026-12-06.md`), but the service still
cannot ingest an audit event. M2 is the first vertical slice: a synthetic
producer publishes a contract-valid event to RabbitMQ, the service validates,
redacts and persists it, and acknowledges it only after the database commit.
This proves the riskiest part of the design — identity, strict parsing,
canonicalization, idempotency, rejection storage and outage behaviour — before
the query API, Keycloak and console are built on top of it.

The behaviour is already specified in `docs/` (the architecture baseline) but
has no OpenSpec behavior baseline and no implementation. This change turns the
relevant `docs/` requirements into an approved, testable specification and a
small implementation plan. It does not change the canonical contracts and does
not resolve any open organizational decision.

## What Changes

- Add a **development-only synthetic producer** that publishes contract-valid
  v1 events with persistent delivery, publisher confirms, `mandatory = true`,
  a broker-validated `user_id`, and explicit handling of confirms, returns and
  publish timeouts. Each logical publication has a UUID AMQP `messageId`
  generated once and preserved across retries; the contract `eventId` is also
  preserved across retries.
- Provision the **RabbitMQ topology before runtime startup** with a dedicated
  administrative bootstrap account: durable topic exchange `audit.events`,
  routing key `audit.event.v1`, quorum ingest queue `audit.events.ingest`,
  dead-letter exchange/queue, delivery limit, `overflow = reject-publish`, and
  development-only quorum group size `1`. The runtime consumer passively
  verifies the pre-provisioned exchange and queue with read-only permissions;
  it never declares, binds, deletes or alters topology.
- Add **least-privilege broker accounts**: `audit-bootstrap` for one-time
  topology/account provisioning only; `audit-producer-dev` for publishing to
  the designated exchange only; `audit-consumer-dev` for consuming from the
  designated queue only. No runtime account carries the `impersonator` tag,
  and the runtime consumer never connects as an administrator.
- Add the **ingestion consumer**: identity resolution, size/depth limits,
  strict UTF-8 and strict JSON parsing, duplicate-key detection, supported
  version check, strict JSON Schema validation, semantic rules, source
  authorization, UTC normalization, redaction, RFC 8785 canonicalization,
  content hashing, transactional persistence and acknowledgement only after
  commit.
- Add **strict parsing before canonicalization**: reject invalid UTF-8,
  invalid JSON, duplicate object keys at any nesting level, lone surrogates
  and non-finite numeric values (including `1e400`) before the value reaches
  the canonicalizer. Use the vetted `@humanwhocodes/momoa` parser (exact
  version pinned) rather than plain `JSON.parse` for duplicate-key validation.
- Adopt **`canonicalize@5.1.0`** for RFC 8785 canonicalization. Do not
  implement a bespoke JCS canonicalizer. Verify the exact version, lockfile
  integrity, Apache-2.0 license and available provenance evidence at
  installation time.
- Add **redaction** as a mandatory final gate: recursive, case-insensitive
  key-based masking in `change.*` and `metadata`, `redactedPaths` recording,
  no value scanning. Unresolved actor identifiers are never stored in
  plaintext; **HMAC identifier storage is not implemented** (T5 open).
  Rejected AUTHENTICATION payloads receive authentication-specific masking
  (R-01) in addition to the deny-list.
- Add the **PostgreSQL data model and initial migration**: `audit_events` and
  `ingestion_rejections`, the partial unique `(producerId, batchId,
  batchSequence)` index, the `batchSequence < batchTotal` check, a unique
  `rejectionKey`, database `receivedAt`, append-only application privileges,
  and separate migration and application roles. Prisma expresses the model;
  raw SQL carries the partial index, check constraint, rejection unique index
  and grants.
- Add **idempotent rejection persistence**: a stable rejection key derived
  from the domain separator `audit-rejection:v1`, the trusted broker
  principal, the AMQP `messageId` and the raw-body SHA-256, encoded with
  unambiguous length prefixes. `INSERT ... ON CONFLICT ("rejectionKey") DO
  NOTHING` stores at most one row per delivery; the row/byte budget increments
  only when a new row is stored; a duplicate rejection is acknowledged only
  after the existing durable row is confirmed. Missing `messageId` uses an
  explicitly marked content-level fallback based on the trusted principal and
  raw-body digest; identical bodies from the same producer collapse under that
  fallback and per-attempt accounting is not claimed.
- Add **idempotent acceptance and conflict detection**: `ON CONFLICT
  ("eventId") DO NOTHING`, identical-content duplicate acknowledgement,
  `CONFLICTING_EVENT_ID` rejection and alert on different content, and the
  R-06 re-check when the batch unique index fires concurrently.
- Add the **rejection store**: the 12 documented reasons, recursive masking
  for parseable payloads, metadata + SHA-256 only for unparseable/oversized/
  too-deep bodies, configurable development budgets, and no acknowledgement
  when the rejection row cannot be committed. Raw-body SHA-256 fingerprints
  are restricted to ingestion/operations evidence and are never exposed
  through the query API or logs.
- Add **outage handling**: on PostgreSQL or rejection-store unavailability,
  cancel the consumer, `nack(requeue=true)` in-flight messages, probe with
  backoff, keep messages in the broker, and never dead-letter the backlog. On
  broker connection loss, do not acknowledge before durable persistence;
  reconnect with bounded backoff, passively verify the pre-provisioned
  topology, resubscribe, and process broker redeliveries normally. A topology
  mismatch fails startup and requires explicit operator/administrator repair;
  the service never deletes, recreates or silently alters the queue. Delivery
  limit exhaustion remains the only path to the restricted DLQ, with an alert
  before messages approach the limit.
- Add **broker message-size enforcement**: RabbitMQ `max_message_size =
  1048576` (1 MiB, broker-level) while the application event limit remains
  65,536 bytes. A 65,537-byte payload is delivered and rejected by
  application validation; a payload above 1 MiB is refused by the broker
  before consumer delivery. The residual 64 KiB–1 MiB interval is documented.
- Add **ingestion metrics and tests**: accepted/duplicate/rejected counts,
  rejection reasons, pause state, connection-loss redelivery and
  delivery-count metrics, rejection-store volume/budget, processing time,
  receipt lag and redaction counts. Unit, property-based, integration and
  contract tests cover the mandatory M2 cases; backend coverage remains 100%
  statements/lines/functions/branches globally and per file.

## Capabilities

### New Capabilities

- `audit-event-ingestion`: Pre-provisioned broker topology, least-privilege
  accounts, synthetic producer publish lifecycle, consumer classification,
  passive topology verification, ack-after-commit, dependency and broker
  outage pause/recovery, delivery-limit DLQ safety net, broker message-size
  bound, and ingestion metrics.
- `producer-identity`: Development-only broker-validated `user_id` identity,
  dedicated bootstrap/producer/consumer accounts, static producer registry,
  source product/environment authorization, and forged/missing/unknown/
  mismatching identity refusal. The production mechanism (T1) remains open.
- `audit-event-validation`: Payload size/depth limits, strict UTF-8, strict
  JSON parsing with duplicate-key detection, lonely-surrogate and non-finite
  rejection, supported schema version, strict JSON Schema validation, semantic
  rules, canonical UUID enforcement, UTC normalization, RFC 8785
  canonicalization via `canonicalize@5.1.0`, and validation outcome
  classification.
- `audit-event-redaction`: Recursive key-based masking, `redactedPaths`,
  unresolved actor identifier handling without HMAC, R-01 authentication
  payload masking, R-05 owner-approved hash semantics, and the explicit
  no-value-scanning limitation.
- `audit-event-persistence`: PostgreSQL model and migration, append-only
  privileges, `receivedAt` from the database clock, idempotent event insert,
  conflicting `eventId` detection, batch uniqueness, R-06 concurrency
  classification, and unique rejection identity.
- `ingestion-rejection-store`: Rejection reasons, masked or hash-only
  persistence, the exact idempotent rejection key, durable-write-before-ack,
  duplicate-rejection acknowledgement, development budgets, global blast
  radius (R-02), operator-only hard-budget recovery, and retention
  boundaries.

### Modified Capabilities

None. `openspec/specs/` has no existing capabilities; this change introduces
the first behavior baseline.

## Impact

- **Code:** `apps/api` (new ingestion, strict parsing, canonicalization,
  validation, redaction, persistence, rejection, producer-registry and
  metrics modules; a covered synthetic-producer publish-lifecycle module; new
  Prisma model and migration), a thin synthetic-producer test harness,
  broker/role bootstrap scripts, and root scripts.
- **Dependencies:** exact runtime dependencies `amqplib`, `pg`,
  `canonicalize@5.1.0` and `@humanwhocodes/momoa` (exact version pinned);
  exact dev dependencies `@types/amqplib`, `@types/pg` and `fast-check`.
  No bespoke JCS canonicalizer and no new runtime framework. Existing Ajv 8,
  Prisma 7 and prom-client are reused.
- **Infrastructure:** `infra/docker-compose.yml` gains no new service; the
  existing PostgreSQL 18.7 and RabbitMQ 4.4.1 containers are used. The
  specification requires RabbitMQ `max_message_size = 1048576`; the actual
  Compose/RabbitMQ configuration change is deferred to implementation. Topology
  and broker accounts are provisioned by the bootstrap script, not by the
  runtime consumer.
- **Configuration:** `.env.example` gains the runtime ingestion settings
  (consumer AMQP URL/queue, producer-registry path, payload/depth limits,
  broker maximum message size) plus development-only rejection budgets and
  retry values, and replaces existing concrete development credentials with
  safe placeholders. Runtime `DATABASE_URL` uses exactly `audit_app` and
  `AMQP_CONSUMER_URL` uses exactly `audit-consumer-dev`; startup rejects any
  other username, including operator, superuser or default-administrator
  identities. Bootstrap, producer-test and management credentials live in a
  separate documented operator/test environment, are excluded from the runtime
  schema, and are never read by the consumer. Numeric production values remain
  T6/T9 decisions.
- **Documentation:** `docs/data-model.md`, `docs/security.md` and
  `docs/technical-team-review.md` are synchronized during
  implementation/archive for the new `rejectionKey`, the owner-approved R-05
  semantics, the M2 R-01 masking mitigation, and the deferred
  `audit_archiver` role. This specification phase does not edit those
  canonical documents.
- **Contracts:** `docs/schemas/event.v1.schema.json` and
  `docs/schemas/openapi.v1.yaml` are **unchanged**. No new fields, no version
  bump, no API endpoint.
- **ADRs:** all 12 remain **Proposed**; no status changes.
- **Out of scope:** Keycloak authentication, the query API, batch-result API,
  console features, production producer onboarding/authentication/deployment,
  disaster recovery, archival execution, DLQ drain tooling, load/capacity
  testing, and real Keycloak login/logout capture.

## Dependencies and explicit non-claims

These are carried forward as constraints, not resolved by this change:

- **T1 (production producer authentication):** M2 implements a
  development-only validated-`user_id` mechanism with dedicated
  `audit-producer-dev`/`audit-consumer-dev` broker accounts and a static
  registry. It does not claim a production-grade producer-authentication
  decision.
- **T5 (HMAC identifier storage):** not implemented. Accepted events with an
  `UNRESOLVED` actor do not store the identifier in plaintext; the value is
  removed and the path recorded. Actor-identifier lookup for unresolved
  actors is unavailable until T5 is decided.
- **R-01 (rejected authentication identifiers):** rejected parseable
  AUTHENTICATION payloads are masked at `/actor/identifier` when the actor is
  `UNRESOLVED` or its type cannot be determined. A payload labelled
  `USER`/`SERVICE` is treated as established and its identifier is not masked;
  this is a documented R-01 residual. Whether the long-term treatment is
  masking, removal or HMAC remains open with T5.
- **R-02 (rejection-store blast radius):** the budget is global and the
  consumer pauses for every producer. No per-producer isolation is claimed.
- **R-03 (post-commit durability):** acknowledgement follows the database
  commit, but durability after commit is limited to the configured PostgreSQL
  deployment and its (open) backup/recovery policy. No stronger guarantee is
  claimed.
- **R-05 (content-hash input):** **owner-approved for M2/v1 persistence
  semantics on 2026-12-06.** The hash is computed after normalization,
  validation, redaction and unresolved-identifier removal. Differences only
  in removed or masked values are treated as equivalent, and the first
  successfully persisted event remains authoritative. Residual: the service
  cannot detect differences exclusively in values removed by redaction. This
  does not approve HMAC storage, close T5, or guarantee that every difference
  in the original producer payload is detectable.
- **R-06 (concurrent batch duplicate):** the implementation re-checks the
  `eventId` after a batch-index violation and classifies the delivery as an
  idempotent duplicate when appropriate. This is the recommended handling, not
  a decision on a different rule.
- **C-06 (broker maximum message size):** owner-approved at 1 MiB
  (`max_message_size = 1048576`). This is a broker-level setting, not a
  per-queue setting. The application event limit remains 65,536 bytes; the
  residual bounded interval between 64 KiB and 1 MiB is documented.
- **O6 / T6 / T9 / T11:** no peak-throughput, maximum-batch-size, production
  queue-bound or production rejection-budget claim is made. M2 uses explicit
  development-only values and records them as such.
- **T10 / T13:** the toolchain baseline and service naming remain proposed;
  M2 does not rename packages or approve the baseline.

## Acceptance criteria for M2

The change is complete when the M2 subset of the MVP criteria is proven:
AC-01 is **not claimed complete** in M2; only its ingestion/persistence half
is asserted directly against PostgreSQL, and the `GET /v1/events/{eventId}`
retrieval remains M3. M2 covers AC-02, AC-03, AC-04, AC-05, AC-06, AC-07
(development broker identity, missing/forged identity refusal), AC-10, AC-14
(the ingestion metrics subset) and AC-16, plus the mandatory M2 cases
listed in `design.md` and the OpenSpec delta scenarios. AC-08's ingestion-side
batch uniqueness and counts are covered; the batch-result API is M3. AC-09,
AC-11…AC-13 and AC-15 are later milestones except where they exercise
ingestion semantics.
