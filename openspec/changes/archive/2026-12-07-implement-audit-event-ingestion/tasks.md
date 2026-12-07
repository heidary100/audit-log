# Tasks: Audit Event Ingestion (M2)

> **Status: proposed — do not implement yet.** Implementation is blocked until
> the repository owner and ChatGPT have reviewed and approved this revised
> change. Every task below is unchecked. No task authorises staging,
> committing, pushing, branch changes, volume/database deletion, production
> actions, or an ADR status change.

## 1. Dependencies, configuration and canonical inputs

- [x] 1.1 Add exact runtime dependencies `amqplib`, `pg`,
  `canonicalize@5.1.0` and `@humanwhocodes/momoa` (exact version, currently
  `3.3.13`), exact dev dependencies `@types/amqplib`, `@types/pg` and
  `fast-check`, and the `db:bootstrap`, `db:migrate`, `db:status`,
  `broker:bootstrap`, `producer:send` and `test:integration` scripts; include
  `scripts/**/*.ts` in the typecheck configuration while keeping
  `tsconfig.build.json` limited to `src`; verify `pnpm install
  --frozen-lockfile`, `pnpm -C apps/api typecheck` and `pnpm -C apps/api
  build` succeed.
- [x] 1.2 Extend `apps/api/src/config/env.validation.ts` with every ingestion,
  AMQP, registry, broker-account, limit, retry, probe, broker-maximum-size and
  rejection-budget setting, including development defaults and production
  fail-closed guards (quorum group size, queue bounds, budgets,
  development-only registry, development broker accounts, development
  `CREATEDB`); exclude operator/test-only bootstrap, management,
  DB-bootstrap and `AMQP_PRODUCER_URL` credentials from the runtime schema
  and verify the loader rejects or ignores them; require runtime
  `DATABASE_URL` username exactly `audit_app` and `AMQP_CONSUMER_URL` username
  exactly `audit-consumer-dev`, rejecting superuser, migration, bootstrap,
  producer or default-administrator identities; inspect runtime
  `process.env` to prove operator credentials are absent; enforce
  `MAX_EVENT_PAYLOAD_BYTES <= 65536`, depth 1–32 and
  `RABBITMQ_MAX_MESSAGE_SIZE == 1048576` at startup; verify unit tests cover
  every accepted and rejected value, including boundary integers and
  `NODE_ENV=production` cases.
- [x] 1.3 Update `.env.example` with the runtime values and labels (consumer
  AMQP URL/queue, registry path, limits, broker maximum size, development
  budgets); runtime `DATABASE_URL` SHALL use `audit_app` and
  `AMQP_CONSUMER_URL` SHALL use `audit-consumer-dev`; move `POSTGRES_USER`,
  `RABBITMQ_DEFAULT_USER`/`RABBITMQ_DEFAULT_PASS`, bootstrap/management URLs
  and `AMQP_PRODUCER_URL` to a separate documented operator/test environment;
  replace existing concrete development credentials with safe placeholders,
  correct the stale "M3 migrations" role comment, and add no real secrets;
  verify the runtime loader does not read operator credentials, `docker
  compose -f infra/docker-compose.yml config` resolves, and the documented
  setup flow contains every required name.
- [x] 1.4 Add `config/producer-registry.example.json` and a registry
  loader/validator (unique broker user and producer IDs, kebab-case products,
  supported environments, unknown fields rejected, development-only marker);
  verify missing/invalid files fail startup, the production guard refuses a
  development registry, and a non-development registry fails with a clear
  "T1 not implemented" error.
- [x] 1.5 Add a canonical event-schema loader that resolves
  `EVENT_SCHEMA_PATH` (default the repository
  `docs/schemas/event.v1.schema.json`), compiles it with Ajv 2020-12 strict
  mode and formats, and fails startup on a missing/invalid file; verify unit
  tests plus a test that compiles the real canonical file without copying it.
- [x] 1.6 Add injectable clock/sleeper/backoff abstractions (no direct
  `Date.now`/`setTimeout` in business logic); verify fake-timer tests cover the
  retry, probe and broker-reconnect schedules deterministically.
- [x] 1.7 Verify and record dependency provenance for
  `canonicalize@5.1.0` and the exact `@humanwhocodes/momoa` version: exact
  version, lockfile integrity, Apache-2.0 license, available SLSA provenance
  and maintenance status; add the required license/notice material; verify no
  floating version or bespoke JCS implementation is introduced.
- [x] 1.8 Add the RabbitMQ `max_message_size = 1048576` configuration and
  documentation to the project infrastructure specification/runbook (the
  actual Compose/RabbitMQ edit is deferred to implementation); verify the
  setting is documented as broker-level, not per-queue or per-vhost, and that
  the 64 KiB–1 MiB residual is explicit.
- [x] 1.9 Keep `apps/api/scripts` and `apps/api/test/support` as thin CLI/test
  wrappers; implement all policy, guard, permission and provisioning decisions
  (production `CREATEDB` refusal, broker-account checks, registry validation,
  rejection-key construction) and the synthetic-producer publish-lifecycle
  state machine in covered `apps/api/src` modules; verify every such branch is
  in the coverage input and the scripts contain no untested decision logic.

## 2. Strict parsing and validation pipeline

- [x] 2.1 Implement fatal UTF-8 decoding, the 65,536-byte application limit
  and the non-recursive JSON depth scanner (escaped strings, Unicode escapes;
  root container depth 1); verify boundary tests at 65,536/65,537 bytes and
  depth 32/33, invalid UTF-8, braces inside strings, the broker 1 MiB
  pre-delivery boundary, and that the scanner runs on the raw body before
  parsing.
- [x] 2.2 Implement strict JSON parsing with the exact pinned
  `@humanwhocodes/momoa` parser in `mode: "json"`; walk the AST and reject
  duplicate object keys at any nesting level (including escaped spellings),
  lone surrogates in strings/keys, non-finite numbers including `1e400`,
  invalid syntax and non-JSON values before materializing ordinary objects;
  verify no plain `JSON.parse`-only path is accepted and prototype-safe
  materialization is used.
- [x] 2.3 Implement supported-version checking and Ajv validation with bounded
  `{path, keyword}` rejection detail; verify unknown properties at
  schema-constrained levels, free-form `metadata`/snapshot keys are accepted
  and masked rather than schema-rejected, category/action mismatch,
  success+error, unresolved actor with an ID, successful authentication with
  an unresolved actor, overlong `error.message` (including astral characters
  to prove the configured length semantics), missing/non-string version and
  unsupported version.
- [x] 2.4 Implement the semantic rules (`batch.sequence < batch.total`, all
  batch fields together) and canonical lowercase UUID enforcement; verify
  sequence equal/greater than total, partial batch objects, uppercase,
  `urn:uuid:` and malformed UUIDs are rejected with the documented reasons.
- [x] 2.5 Implement `occurredAt` normalization to UTC with exactly six
  fractional digits (truncate sub-microsecond digits); verify positive/negative
  offsets, date rollover, leap day, `.1`/`.100000` equivalence, `.123456789`
  truncation and schema-pattern conformance.
- [x] 2.6 Implement the deterministic classification order and typed outcome
  values (accepted, duplicate, rejected with reason, dependency unavailable,
  transient failure); verify identity precedes size/parse, size precedes
  parse, strict parse precedes version/schema, version precedes schema, and
  authorization follows schema/semantics.
- [x] 2.7 Add property-based tests for the depth scanner, strict parser
  invariants, timestamp normalization, classification order and validation
  invariants; verify the suite fails if any stage can be skipped or reordered
  or if duplicate-key/lone-surrogate/non-finite rejection is removed.

## 3. Redaction, canonicalization and content hash

- [x] 3.1 Implement the reviewed deny-list matcher (case-insensitive, ignoring
  `_`, `-`, `.`; substring for long terms, exact for short terms); verify
  `PassWord`, `pass-word`, `pass_word`, `pass.word`, `pwd`, `otp`, `pin` and
  `cvv` cases.
- [x] 3.2 Implement recursive masking for `change.before/after/attempted` and
  `metadata`, including arrays and nested objects, with RFC 6901 pointer
  recording, prototype-safe traversal and no retention of original values;
  verify paths for nested matches, whole-object masking, and no path for
  unmatched values.
- [x] 3.3 Implement removal of `actor.identifier` for `UNRESOLVED` accepted
  events with `/actor/identifier` recorded, and prove no HMAC is read or
  written; verify `USER`/`SERVICE` identifiers remain and the HMAC column
  stays null.
- [x] 3.4 Implement rejected-payload masking across the entire parsed
  structure, R-01 masking of an `UNRESOLVED` or indeterminate actor identifier
  (including AUTHENTICATION payloads), and hash-only handling for malformed,
  oversized, too-deep and scalar payloads; verify no plaintext identifier or
  scalar body is stored and the `USER`/`SERVICE`-labelled residual is
  documented.
- [x] 3.5 Integrate the exact pinned `canonicalize@5.1.0` package behind a
  narrow canonicalizer interface; verify the official RFC 8785 Appendix B
  vectors, `-0` → `0`, ECMAScript number serialization, UTF-16 object-key
  ordering, string escaping and key-order/whitespace invariance.
- [x] 3.6 Add project canonicalization vectors for duplicate keys, Unicode,
  numeric boundaries, property ordering and malformed input; verify every
  invalid input is rejected before the canonicalizer and that no bespoke JCS
  implementation exists.
- [x] 3.7 Implement SHA-256 content hashing over the normalized, redacted,
  validated event body after unresolved-identifier removal; verify server-owned
  `receivedAt`/`redactedPaths` are not hash inputs, identical hashes for
  key-order and whitespace variants, a changed non-redacted value changes the
  hash, and masked-only/removed-identifier differences are duplicates under
  the owner-approved R-05 semantics with the first persisted event
  authoritative.
- [x] 3.8 Add property-based tests for redaction idempotence, path validity,
  absence of original values, canonicalization determinism, strict-parser
  rejection and hash stability; verify the tests fail on a deliberately broken
  matcher, parser or canonicalizer.
- [x] 3.9 Run a mutation-testing review of the redaction matcher,
  unresolved-identifier removal, strict-parser duplicate/surrogate/non-finite
  checks, canonical UUID/timestamp checks, hash input, rejection-key
  construction, duplicate/conflict classification and the batch R-06 re-check;
  verify every surviving mutant is killed or explicitly documented.
- [x] 3.10 Add property-based tests for rejection-key construction and hash
  input: same principal/messageId/body is stable; different messageId or body
  changes the key; reason changes do not; length-prefix boundaries and
  multi-byte UTF-8 remain unambiguous; masked/removed content-hash
  equivalence matches the owner-approved R-05 semantics.

## 4. Persistence, migration and roles

- [x] 4.1 Add the Prisma models and enums for `audit_events` and
  `ingestion_rejections` with the documented columns, mappings, indexes and
  relations-free shape, including the 32-byte unique `rejectionKey`; verify
  `prisma generate` and `pnpm -C apps/api typecheck` succeed.
- [x] 4.2 Create the initial migration SQL with both tables, the unique
  `eventId`, the partial unique `(producerId, batchId, batchSequence)` index,
  the `batchSequence < batchTotal` check, the unique `rejectionKey`, the
  documented indexes and the `audit_app` grants; verify a fresh shadow
  database applies it and the catalog contains every constraint/index.
- [x] 4.3 Add the idempotent role bootstrap script (`audit_migrator` with DDL
  and dev `CREATEDB`, `audit_app` with `INSERT`/`SELECT` only, no
  `UPDATE`/`DELETE`/DDL), run by the operator-only development
  `POSTGRES_USER`/bootstrap principal; update `prisma.config.ts` to require
  `DATABASE_MIGRATION_URL` for CLI commands with no runtime-URL fallback, and
  document the existing-volume path; verify the script can run twice without
  error, never drops a database or volume, `NODE_ENV=production` refuses the
  development `CREATEDB` grant, and no runtime process receives the bootstrap
  principal or migration credentials.
- [x] 4.4 Apply the migration as `audit_migrator` with `prisma migrate deploy`
  and verify `prisma migrate status`; connect as `audit_app` and prove
  `INSERT`/`SELECT` work while `UPDATE`, `DELETE` and DDL are denied; verify
  the runtime environment contains only the restricted application connection
  and no migration credentials/privileges.
- [x] 4.5 Add a shared `pg.Pool` provider wired into `PrismaPg` with
  `disposeExternalPool: false`, and close the pool on shutdown; verify the
  health `SELECT 1`, Prisma smoke test and shutdown tests stay green.
- [x] 4.6 Implement the event repository over a narrow `Queryable` interface:
  accepted insert with `ON CONFLICT (eventId) DO NOTHING RETURNING`,
  duplicate/conflict classification, batch-index violation with the R-06
  re-check, check violation, SQLSTATE mapping, DB-clock `receivedAt`, typed
  projections and content-hash comparison; verify unit tests cover every
  branch with fakes.
- [x] 4.7 Implement the rejection repository: exact `rejectionKey`
  construction from the documented domain separator/tags/length prefixes,
  `INSERT ... ON CONFLICT (rejectionKey) DO NOTHING RETURNING`, read-back by
  key when no row is returned, budget increment only on a new row,
  duplicate-before-ack confirmation and append-only behaviour; verify unit
  tests with a fake database cover every branch.
- [x] 4.8 Add live integration tests for database uniqueness, duplicate batch
  positions, the check constraint, unique `rejectionKey`, role privileges and
  expected batch counts; verify they skip safely without the project database
  and pass against `127.0.0.1:5433/audit_logs`.
- [x] 4.9 Add live concurrency tests for identical and conflicting duplicate
  deliveries and for two events racing for one batch position; verify exactly
  one row is stored and the loser is classified as duplicate/conflict or
  `DUPLICATE_BATCH_SEQUENCE` per R-06.
- [x] 4.10 Add live tests for producer-scoped batch namespaces and recoverable
  batch identity; verify two producers with the same `batchId` remain
  independent and a parsed rejection stores the valid `batchId`.
- [x] 4.11 Verify and document the Prisma drift workflow with the custom
  partial index/check constraint/unique rejection index (`migrate deploy` for
  application, no silent reset); if unavoidable drift appears, record it and
  ask the owner before any reset or fallback index change.
- [x] 4.12 Add exact rejection-key unit vectors covering the domain separator,
  `0x01`/`0x02` tags, 4-byte big-endian length prefixes, multi-byte UTF-8,
  ambiguous-looking field boundaries, missing message ID, missing principal
  and reason-not-in-key; verify byte-for-byte stability.
- [x] 4.13 Add positive, negative and concurrent integration tests for
  rejection idempotency: same principal/messageId/body inserts once; different
  messageId inserts separately; missing messageId collapses identical bodies
  from one principal; concurrent inserts produce one row; duplicates do not
  increment budgets; a classification change does not insert a second row.
- [x] 4.14 Verify raw-body SHA-256 fingerprints are restricted to
  ingestion/operations: not present in the M2 persistence/output boundary,
  not written to application logs, not used as a secret or authentication
  token, and not exposed in metrics labels; defer the query-API response
  exposure test to M3.
- [x] 4.15 Synchronize the canonical documentation during
  implementation/archive: update `docs/data-model.md` §3 for `rejectionKey`
  and its uniqueness, §7 for the owner-approved R-05 semantics and residual;
  update `docs/security.md` §9 so conflicting `eventId` reuse is not described
  as never acknowledged when R-05 masked-only equivalence applies, and §4 for
  the M2 R-01 masking mitigation without marking R-01 or T5 resolved; update
  `docs/technical-team-review.md` for R-05; document that `audit_archiver`
  remains deferred to the archival milestone and no `audit_archiver` grants
  are created in M2; verify all 12 ADRs remain Proposed and no contract file
  changes.
- [x] 4.16 Add a disposable-project-database migration failure/rollback test:
  verify the additive migration fails safely without dropping existing data,
  volumes or broker messages, that no destructive down migration is written,
  and that the isolation guard refuses non-project databases and never touches
  `other-*`.

## 5. Rejection store and budgets

- [x] 5.1 Implement the rejection row builder for all 12 reasons, safe
  metadata (`producerId`, `brokerUserId`, `amqpMessageId`, canonical `eventId`,
  valid `batchId`, `bodySha256`, `bodySize`, `rejectionKey`), bounded
  sanitized `detail` and the payload policy from design decision 4; verify
  every reason and the absent/invalid identifier cases.
- [x] 5.2 Implement the rejection insert with commit-before-ack, exact-key
  duplicate read-back, duplicate acknowledgement only after the existing row
  is confirmed, and a failure path that never acknowledges or discards the
  message for any rejection-write failure (including unknown SQLSTATEs); verify
  a controllable insert failure pauses and leaves the delivery unacknowledged.
- [x] 5.3 Implement the rejection budget service (row, byte and write-rate
  limits; startup seed; new-row-only increments; duplicate no-increment;
  periodic re-seed; `audit_rejection_store_rows` and `budget_ratio` values);
  verify hard limits pause, the rate bucket waits for refill, and the
  single-instance limitation is documented.
- [x] 5.4 Add unit tests for budget boundaries, ratio calculation, re-seed,
  new-row-only increments, duplicate no-increment, temporary write-rate pause
  (no ack, no budget increment, automatic refill resume) and hard-budget
  pause/resume decisions with fake timers; verify no branch is left uncovered.
- [x] 5.5 Add live integration tests for a masked parseable rejection, a
  hash-only malformed/oversized/too-deep/scalar rejection, an R-01
  authentication payload, duplicate rejection acknowledgement and the budget
  hard limit; verify no raw body, token or unresolved identifier is stored and
  no acknowledgement occurs on failure.
- [x] 5.6 Add the hard-budget recovery test: reach the hard limit, assert
  pause/no-ack/no-auto-delete/no-auto-increase, then raise the configured
  budget through the documented operator review and verify resume without
  loss; verify M2 contains no archival job and no automatic deletion path.
- [x] 5.7 Add tests proving `bodySha256`/`rejectionKey` are not present in the
  M2 persistence/output boundary, application logs or metric labels; defer the
  query-API response exposure test to M3 because the query API is out of M2
  scope; verify access remains restricted to ingestion/operations.

## 6. Broker accounts, topology and vertical slice

- [x] 6.1 Implement the first-party AMQP interfaces and the `amqplib` adapter
  (connect, passive verify, consume, ack, nack, cancel, connection/channel
  events, drain); verify unit tests with a fake adapter and an integration
  connection to the project broker.
- [x] 6.2 Add the broker bootstrap script that creates `audit-bootstrap`,
  `audit-producer-dev` and `audit-consumer-dev`; provision the exchange,
  quorum ingest queue, DLX/DLQ, bindings, `at-least-once` dead-letter strategy,
  `overflow=reject-publish`, delivery limit, configured length/byte bounds and
  the development-only group-size guard; set the permissions exactly as
  specified and never add `impersonator`; verify re-running the script is
  idempotent and that the management verifier checks exchange/queue
  properties, arguments, DLX configuration and bindings before consumer
  startup.
- [x] 6.3 Implement consumer passive existence verification with read-only
  permissions: check exchange/queue existence, never declare/bind/delete/alter,
  fail clearly when missing and require explicit operator/administrator repair;
  verify the consumer has no management/configure/write permission. Property,
  argument, DLX and binding verification is performed by the bootstrap
  management verifier before startup, not by the consumer.
- [x] 6.4 Implement the consumer lifecycle for the valid path: background
  connect with retry, prefetch, `noAck=false`, sequential processing, tracked
  deliveries, ack only after the processor outcome, and graceful shutdown;
  verify unit tests with fake channels and timers.
- [x] 6.5 Implement the synthetic producer publish-lifecycle state machine in
  a covered `apps/api/src/producer` module with persistent delivery,
  `mandatory=true`, a UUID `messageId` generated once per logical publication
  and preserved across retries, preserved `eventId`, `user_id`, content type,
  confirm/return correlation, timeout, backpressure handling and
  `audit-producer-dev`-only credentials; implement the thin CLI/test harness
  under `test/support`/`scripts` as wrappers; verify unit tests with fake
  channels/timers cover the lifecycle and a CLI publish reaches the project
  broker.
- [x] 6.6 Add integration tests for the real permission boundaries:
  `audit-producer-dev` cannot consume or declare; `audit-consumer-dev` cannot
  publish or administer; the runtime does not use `audit-bootstrap`; no
  account carries `impersonator`; missing, forged, unknown and mismatching
  identities are rejected/refused. Create a test-only broker account that is
  authenticated but deliberately absent from the registry for the
  `UNKNOWN_PRODUCER` case; verify through the management API and real broker,
  not mocked authorization.
- [x] 6.7 Add integration tests for the broker maximum message size: read the
  effective broker value through diagnostics or the management API and assert
  1,048,576; a 65,537-byte body is delivered and rejected by application
  validation; a body above 1,048,576 bytes is refused by the broker before
  consumer delivery; no application rejection row exists for the
  broker-refused body; the setting is documented as broker-level.
- [x] 6.8 Run the first end-to-end vertical slice: bootstrap, start consumer,
  publish one contract-valid event, consume, validate, redact, canonicalize,
  persist, acknowledge, and observe the accepted metric; verify the row and
  canonical event in PostgreSQL and that no M1 test regresses.
- [x] 6.9 Add the development runbook commands (bootstrap roles, migrate,
  bootstrap broker accounts/topology, start consumer, publish synthetic event,
  apply/raise the broker max message size, inspect metrics) to `infra/README.md`
  or the appropriate development document; verify every command runs as
  written.

## 7. Failure semantics and mandatory cases

- [x] 7.1 Add live tests for same-content duplicates, different-content
  conflicts, different-producer reuse and concurrent races; verify one stored
  row, the correct duplicate/`CONFLICTING_EVENT_ID` classification and the
  security-alert log/metric.
- [x] 7.2 Add live tests for duplicate batch positions, concurrent same
  position (identical and different events), expected counts and producer
  namespaces; verify R-06 never produces a false `DUPLICATE_BATCH_SEQUENCE`
  for an idempotent duplicate and duplicate rejections do not inflate counts.
- [x] 7.3 Add unit tests for the explicitly enumerated transient SQLSTATEs
  (`40001`, `40P01`, `57014`) and `PROCESSING_FAILED` after exhaustion,
  including the masked rejection write; verify unlisted SQLSTATEs
  (`42501`, `57P01`, `57P02`, `57P03`, unknown values) pause and are never
  acknowledged, no acknowledgement occurs before the rejection commit, any
  rejection-write failure pauses, and permanent validation failures do not
  retry.
- [x] 7.4 Implement and test the pause/recovery state machine for database,
  rejection-store and broker outages: cancel, nack all tracked deliveries with
  requeue, probe with backoff, passively verify topology, resubscribe, clear
  the pause; verify no acknowledgement, no dead-lettering of the backlog and
  no message loss.
- [x] 7.5 Add a serial live outage test that stops only `audit-postgres`,
  asserts the paused/no-ack/backlog state, restarts it in `finally` and
  verifies recovery; verify the guard refuses any non-project container and
  never touches `other-*`.
- [x] 7.6 Add a serial live broker-outage test: restart only the project
  broker, assert no ack before durable persistence, reconnect with bounded
  backoff, passive topology verification, resubscribe, broker-redelivery
  classification, connection-loss redelivery metrics and delivery-count alert;
  restart in `finally` and verify no loss.
- [x] 7.7 Add the hard-budget operator-recovery test: reach the hard limit,
  assert pause/no-ack/no-auto-delete/no-auto-increase/no-auto-resume; raise the
  configured budget and recreate the consumer, verify startup recalculates
  existing usage, resumes only when the new limits permit, and drains the
  backlog without duplicating events or rejections; verify a still-exhausted
  budget remains paused.
- [x] 7.8 Add a bootstrap-verifier topology-mismatch test: create a dedicated
  test queue with wrong arguments or a missing binding, assert the management
  verifier fails before consumer startup without delete/recreate, verify
  explicit operator repair restores verifier success, and confirm the runtime
  consumer has no configure/write/management permission.
- [x] 7.9 Add live tests for the delivery limit and DLQ using a dedicated test
  queue with a low limit and a test consumer that increments delivery count;
  verify the message reaches the DLQ only after the limit, the alert fires
  before the limit, and classified rejections never reach it.
- [x] 7.10 Add live tests for queue overflow (negative confirm), mandatory
  routing (return), confirmed publish, a dedicated project-broker restart
  survival test, confirm timeout (unit with fake timers) and publish retry
  with the same `eventId` and `messageId`; verify the producer treats every
  failure as a failure and never silently drops the event.
- [x] 7.11 Add the ack-after-commit crash test: persist and commit, close the
  channel without acknowledging, redeliver, and verify the second delivery is
  an idempotent duplicate with one stored row.
- [x] 7.12 Add the full invalid-event matrix through the live broker: valid,
  schema-invalid, malformed, duplicate-key, lone-surrogate, non-finite,
  oversized (65,537 application limit), too-deep, unsupported version,
  unauthorized product, duplicate batch position and conflicting event ID;
  verify the stored reason, safe payload, acknowledgement, no pause for a
  single invalid message and metrics for each.
- [x] 7.13 Add live tests for sensitive values in normal deny-list keys and in
  innocuously named authentication fields; verify normal keys are masked, an
  `UNRESOLVED` or indeterminate actor identifier is masked (R-01), the
  `USER`/`SERVICE`-labelled residual is asserted and documented, and the
  innocuous field is asserted as undetected (documented limitation).
- [x] 7.14 Add property/state-machine tests for the pause/resume invariants
  (no ack while paused, every tracked delivery nacked, no duplicate ack, no
  delivery lost, broker reconnect does not ack an unstored message) and the
  five-class outcome totality; verify the tests fail on an injected double-ack
  or lost-delivery mutant.
- [x] 7.15 Add a cross-check that ordinary AMQP redelivery of a rejected
  message creates one rejection row, does not double the budget, and does not
  change the stored reason; verify the duplicate is acknowledged only after
  the existing durable row is confirmed.
- [x] 7.16 Add a serial integration test for rejection-store outage using a
  test-only PostgreSQL trigger or equivalent integration-test mechanism on the
  project database; do NOT add an application environment switch or production
  runtime switch. Assert pause/no ack/backlog retention, followed by recovery
  and successful persistence after the fault is removed, with no duplicate row
  or budget inflation; verify the test cannot target `other-*` or a non-project
  database.
- [x] 7.17 Add log-content safety tests with a fixture containing a password,
  token and unresolved identifier: verify validation, redaction, rejection and
  outage logs contain only identifiers, reason and path, never the body,
  payload value, secret or stack trace; inspect captured structured logs and
  verify no `bodySha256`/`rejectionKey` appears.

## 8. Observability

- [x] 8.1 Replace the M1 placeholder counters with the documented metrics
  (`audit_ingest_messages_total{result}`,
  `audit_ingest_rejections_total{reason}`, pause, outage, processing, lag,
  redactions, rejection-store rows/ratio, duplicate rejections,
  connection-loss redeliveries, delivery count) using bounded label values
  only; verify the metrics endpoint exposes them from the first scrape.
- [x] 8.2 Instrument the consumer, repository, rejection, redaction and
  reconnect paths so accepted/duplicate/rejected outcomes, rejection reasons,
  processing time, receipt lag, redaction counts, duplicate rejections, pause
  transitions and connection-loss redeliveries are recorded exactly once per
  delivery; verify unit tests with a fake registry.
- [x] 8.3 Add unit/integration tests for metric increments and label bounds;
  verify no producer identifier, payload value, `rejectionKey`, `bodySha256`
  or unbounded reason appears as a label.
- [x] 8.4 Document the Prometheus alert rules for `CONFLICTING_EVENT_ID`,
  `PRODUCT_NOT_AUTHORIZED`, identity failures, sustained pause, rejection-store
  pressure, duplicate rejections, connection-loss redeliveries, delivery-count
  pressure (development default 80% of the limit; T9) and DLQ depth; verify the
  rule file/commands are syntactically valid and do not claim a pager
  integration.

## 9. Verification, coverage and reviews

- [x] 9.1 Run `pnpm -C apps/api test:coverage` and achieve 100% statements,
  lines, functions and branches globally and for every first-party production
  source file; verify the coverage input includes every `apps/api/src` file,
  excludes only specs/generated code, does not exclude a production source file
  to improve coverage, and contains no coverage-ignore directive or temporary
  threshold reduction; verify the existing CI coverage job still enforces the
  same global and per-file gate.
- [x] 9.2 Run `pnpm -C apps/api lint`, `pnpm -C apps/api typecheck`,
  `pnpm -C apps/api build` and the root `pnpm lint`/`pnpm typecheck`; verify all
  pass with the new modules.
- [x] 9.3 Run `pnpm contract`; verify the event schema, OpenAPI lint/bundle and
  all contract tests remain unchanged and green (no canonical contract edits).
- [x] 9.4 Run the full integration suite (`RUN_INTEGRATION=1`) and the serial
  outage tests; record every mandatory-case result and the exact commands.
- [x] 9.5 Verify the infrastructure isolation guard rejects non-project
  PostgreSQL/AMQP URLs and containers, and confirm `other-*` containers and
  ports 5432/6379/3000/3002/5173 were never touched.
- [x] 9.6 Request an independent `qa-reviewer` review of the revised
  specification, tests, coverage, contract and integration evidence; verify
  the report records the exact reviewer model ID and skill IDs, and every
  Medium/High finding is closed or explicitly accepted.
- [x] 9.7 Request an independent `security-reviewer` review of identity,
  broker permissions, strict parsing/canonicalization, rejection-key
  idempotency, raw-body fingerprint handling, R-01/R-02/R-03/R-05 claims,
  secrets, database privileges and outage behaviour; verify the report records
  the exact reviewer model ID and skill IDs, and every Medium/High finding is
  closed or explicitly accepted.
- [x] 9.8 Produce the M2 completion report (work, agents, files, commands,
  tests, coverage, defects, risks, Git status, next milestone) and obtain owner
  acceptance before declaring M2 complete.

## Workflow follow-up

- Owner and ChatGPT review of this revised proposal, design, specs and tasks
  before any implementation starts.
- After approval, implement in milestone order; every task that changes
  production source records its coverage impact, and the final completion
  report includes the global and per-file coverage result.
- Do not stage, commit, push, switch branches or alter history — the owner
  commits explicitly.
- Archive the change only after implementation, independent reviews and owner
  acceptance are complete.
