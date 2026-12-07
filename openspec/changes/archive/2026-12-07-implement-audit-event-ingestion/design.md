# Design: Audit Event Ingestion (M2)

## Context

See `proposal.md` for motivation and
`openspec/changes/implement-audit-event-ingestion/specs/` for the required
behaviour. This document records only the constraints and technical choices
needed to build it.

**Current state (verified 2026-12-06).** M1 is accepted
(`docs/reviews/m1-foundation-acceptance-2026-12-06.md`). The repository has a
NestJS 12.6.3 ESM application, Prisma 7.10.1 with an empty schema, typed
environment validation, health and metrics endpoints, an isolated Docker
Compose environment, and Vitest with a 100% per-file coverage gate measured on
`dist-test`. The root `.gitlab-ci.yml` exists with install, typecheck, test,
coverage, contract and lint jobs; its `coverage` job runs
`pnpm test:coverage` and enforces the 100% gate. M2 must keep that gate and
adds its unit/contract coverage to it; integration tests remain local-only
unless a later change adds Docker-capable CI. There is no AMQP dependency, no
domain table and no migration. The `other-*` containers and ports 5432/6379/3000/3002/5173 are
outside this project.

**Authoritative inputs.** `docs/messaging.md` (topology, outcomes, outage
procedure, producer duties), `docs/data-model.md` (tables, constraints, insert
flow, roles), `docs/security.md` (trust boundaries, redaction, R-01/R-02),
`docs/event-contract.md` and `docs/schemas/event.v1.schema.json` (validation and
canonical forms). This design references them instead of duplicating them.

**Infrastructure facts.** Compose provides PostgreSQL 18.7 on
`127.0.0.1:5433` and RabbitMQ 4.4.1 on `127.0.0.1:5672`/`15672`. The
`quorum_queue` and `stream_queue` feature flags are enabled on the development
broker, which is required for quorum-queue `at-least-once` dead-lettering. No
database init script and no `audit_app`/`audit_migrator` roles exist yet. The
broker's `max_message_size` is not yet configured and currently uses the
RabbitMQ default.

**Owner decisions applied on 2026-12-06.**

- R-05 is approved for M2/v1 persistence semantics with the documented
  privacy/integrity limitation.
- Rejection persistence requires an idempotent rejection identity.
- RFC 8785 canonicalization uses `canonicalize@5.1.0` with strict parsing
  before canonicalization; no bespoke canonicalizer.
- The development broker uses three dedicated accounts:
  `audit-bootstrap`, `audit-producer-dev` and `audit-consumer-dev`.
- RabbitMQ `max_message_size = 1048576` (1 MiB) is approved.
- M2 remains a development-only synthetic ingestion slice.
- T1, T5, R-02 and R-03 remain unresolved production conditions.

**Constraints.** No HMAC identifier storage (T5 unsigned). No producer-level
fault-isolation claim (R-02) and no post-commit durability guarantee (R-03).
At-least-once delivery, at most one stored row per `eventId`; never
"exactly-once". No ADR status changes, no production deployment, no volume or
database deletion. This is a specification-only phase: no application source,
dependency installation, migration or Compose change is made yet.

**Documentation inconsistency to correct during implementation.**
`.env.example` says the least-privilege roles arrive with "M3 migrations",
while `docs/data-model.md §6` and `docs/security.md §3` define them and
`docs/development.md §6` maps M2 to Phases 3–4. M2 follows the data-model and
security documents and corrects the stale comment; this is a factual
correction, not a new decision.

## Goals / Non-Goals

**Goals**

- Prove one complete vertical slice: synthetic producer → RabbitMQ → consumer
  → strict parsing/validation/redaction/canonicalization → PostgreSQL →
  acknowledgement after commit.
- Implement the documented failure semantics before adding breadth: mandatory
  routing, confirms and returns, duplicate/conflict classification, batch
  uniqueness, dependency and broker pause/recovery, delivery-limit DLQ, and a
  bounded, idempotent rejection store.
- Make every mandatory M2 case testable, with unit, property-based and live
  integration evidence and 100% backend coverage (global and per file).
- Keep the development-only identity honest, least-privileged and fail closed
  outside development.

**Non-Goals**

- Production producer authentication (T1), Keycloak, the query API, the batch
  result API, the console, archival, DLQ drain tooling, load/capacity testing,
  TLS, and disaster recovery.
- A distributed rejection-store quota across replicas, per-producer isolation,
  or any availability guarantee beyond the documented single-consumer
  development setup.
- Changes to `docs/schemas/event.v1.schema.json` or
  `docs/schemas/openapi.v1.yaml`, or to any ADR status.

## Decisions

### 1. AMQP boundary, topology provisioning and consumer lifecycle

**Decision.** Implement a first-party, injectable AMQP boundary over
`amqplib` rather than the `@nestjs/microservices` RabbitMQ transport. The
boundary exposes connect, passive verify, consume, ack, nack, cancel, and
connection events through small first-party interfaces. It does not expose
topology modification to the runtime consumer.

**Topology is pre-provisioned.** A dedicated `audit-bootstrap` account, used
only by the bootstrap script, provisions the durable topic exchange
`audit.events`, the quorum ingest queue `audit.events.ingest` bound to
`audit.event.v1`, and the durable DLX/DLQ pair. It also creates the producer
and consumer accounts and their permissions. The runtime consumer starts only
after this bootstrap has completed.

**Bootstrap verification.** The operator-only bootstrap management verifier
checks the exchange and queue type/durability, every expected queue argument
(including DLX/DLQ configuration and bounds), and both expected bindings
before the consumer starts. Any mismatch fails clearly; the service never
deletes, recreates or silently alters a resource. An operator/administrator
must repair it explicitly.

**Passive verification.** The runtime consumer verifies only the expected
exchange and queue existence with passive declarations and read-only
permissions. RabbitMQ 4.3.1+ permits a passive
`exchange.declare`/`queue.declare` with any one permission on the target
resource; the consumer has `read` on both. It cannot see queue arguments over
AMQP and therefore does not attempt property/argument verification. It never
performs a non-passive declaration, binding, deletion or alteration and has no
management permission. A missing exchange/queue fails startup with a clear
error; the bootstrap verifier is the property/argument/binding gate.

**Consumer lifecycle.** The consumer runs one sequential handler per process
(prefetch configurable, default 10), tracks every unacknowledged delivery, and
acknowledges only after the processor returns an accepted, duplicate,
committed-rejection or confirmed-duplicate-rejection outcome.

**Dependency pause.** Pause is a state machine: `basic.cancel` the consumer,
`basic.nack` every tracked delivery with `requeue = true`, probe the failed
dependency with exponential backoff (1 s → 30 s cap), passively verify the
topology again, re-subscribe and clear the pause. Shutdown uses the same
cancel/nack path. `basic.reject` and `basic.nack(requeue = false)` are never
used by the consumer; classified rejections are stored, not dead-lettered.

**Broker outage.** A lost broker connection is not a dependency-pause path.
The broker requeues unacknowledged messages; connection loss increments the
quorum-queue delivery count. The consumer does not acknowledge anything it has
not durably persisted. It reconnects with bounded backoff, passively verifies
the pre-provisioned topology, resubscribes, and processes broker redeliveries
through normal classification. Connection-loss redeliveries and delivery
counts are exposed as metrics, and an alert fires before messages approach the
configured delivery limit. The consumer does not deliberately close a channel
or connection while holding unacknowledged messages.

**Rationale.** The Nest transport hides publisher confirms/returns, does not
give clean control over `basic.cancel` plus requeue of in-flight messages, and
auto-acknowledges by default. Those are exactly the audit-critical semantics.
`amqplib` is the mature, documented client for quorum-queue arguments,
confirms, returns, and manual acknowledgement. Pre-provisioning plus passive
verification keeps topology-modification power out of the runtime process.

**Alternatives considered.** `@cloudamqp/amqp-client` is a credible
ESM/TypeScript option but has a smaller operational history for these specific
quorum-queue semantics. `rabbitmq-client` adds reconnection but imposes its own
confirm/consumer model. A Nest transport plus manual channel access would still
lack producer confirms and clean pause control. Runtime topology declaration
was rejected because it requires `configure` permission and gives the consumer
mutation power it does not need.

**Consequences.** The AMQP wrapper must be thin enough to unit-test every
branch with fakes and must not swallow connection errors. Processing is
sequential per instance; concurrency comes from multiple replicas, and the
batch-concurrency cases are exercised at the repository level. The bootstrap
must run before the consumer; a missing topology is a startup failure, not an
auto-repair.

### 2. Database boundary and persistence classification

**Decision.** Create one `pg.Pool` and share it with Prisma through
`new PrismaPg(pool, { disposeExternalPool: false })`. Prisma owns the schema,
migrations and future typed query access; ingestion uses parameterized raw SQL
on the same pool because it needs SQLSTATE codes, constraint names,
`ON CONFLICT`, the partial batch index, the check constraint, and database
clock values. The pool is closed once on shutdown.

Each event or rejection write is a single PostgreSQL statement (an implicit
transaction) and the acknowledgement follows its successful resolution. The
accepted-event insert is:

`INSERT … ON CONFLICT ("eventId") DO NOTHING RETURNING id, "receivedAt"`.

- Row returned → accepted; observe receipt lag; acknowledge.
- No row → read the existing `producerId` and `contentHash`. Same producer and
  same hash → idempotent duplicate; any difference → rejection
  `CONFLICTING_EVENT_ID` plus a structured security-alert log and metric.
- Unique violation on the batch index → re-read the `eventId` before
  classifying. If it now exists, apply the duplicate/conflict rule; otherwise
  record `DUPLICATE_BATCH_SEQUENCE` (the R-06 recommendation).
- Check violation on `batchSequence < batchTotal` → `BATCH_SEQUENCE_OUT_OF_RANGE`
  (defence in depth; semantic validation normally catches it first).

**Rejection insert.** Compute the stable `rejectionKey` from decision 6 and
use:

`INSERT INTO ingestion_rejections (..., "rejectionKey") VALUES (...)
 ON CONFLICT ("rejectionKey") DO NOTHING RETURNING id, "receivedAt"`.

- Row returned → a new rejection is durably stored; increment the rejection
  row/byte budgets once; acknowledge.
- No row → select the existing row by `rejectionKey`. If found, the rejection
  is an idempotent duplicate: acknowledge only after that durable row is
  confirmed, and do not increment the budget. If the select unexpectedly finds
  no row, treat the delivery as a transient failure (the append-only role
  cannot delete rows, so this indicates a race or deployment fault), retry the
  bounded path, then pause rather than acknowledge.
- A duplicate rejection never pauses ingestion and never creates a second row.
- The first stored rejection row remains authoritative. A later software
  version may classify the same delivery differently, but `reason` is not in
  the key and the row is not updated; the service keeps the first diagnostic
  and acknowledges the duplicate.

SQLSTATE handling is explicit:

| SQLSTATE / condition | Class | Action |
|---|---|---|
| `23505` eventId constraint | Duplicate/conflict | Re-read and classify |
| `23505` batch-position constraint | Batch collision | R-06 re-check, then classify |
| `23505` rejectionKey constraint | Duplicate rejection | Re-read by key; ack only when confirmed |
| `23514` batch check | Permanent rejection | `BATCH_SEQUENCE_OUT_OF_RANGE` |
| `40001`, `40P01`, `57014` | Transient message-level (explicitly enumerated only) | Bounded retries (3; ~0.2 s/1 s/5 s), then `PROCESSING_FAILED` |
| `08000`, `08003`, `08006`, `53300`, `42501`, `57P01`, `57P02`, `57P03`, connection refused/reset/timeout | Dependency or deployment unavailable | Pause; never acknowledge |
| `53100`, `53200`, `54000` | Storage unavailable | Pause; never acknowledge |
| `42P01`, `42703` (missing table/column) | Deployment/storage unavailable | Pause and alert |
| Anything else | Dependency or deployment unavailable | Pause and alert; never acknowledge |

Only the explicitly enumerated `40001`, `40P01` and `57014` codes are
message-level transient. Any unlisted SQLSTATE is fail-closed: it pauses and
is never acknowledged. Any rejection-write failure of any kind also pauses.

A crash after the insert commits but before the acknowledgement is absorbed by
the broker redelivery and the duplicate path. No stronger post-commit claim is
made (R-03).

**Rationale.** Prisma's raw-query error wrapping obscures the SQLSTATE and
constraint name needed for correct classification; using the driver directly
keeps the classification deterministic and testable. Sharing the pool avoids
two connection sets and keeps shutdown simple. Single-statement writes are
atomic and make the commit-before-ack boundary obvious. `ON CONFLICT DO
NOTHING` plus a read-back is append-only and does not require `UPDATE`.

**Alternatives considered.** Prisma `$transaction`/`$queryRaw` alone (opaque
error codes, interactive-transaction retry semantics), a second pool (extra
connections and lifecycle), application-level dedupe caches (not durable),
advisory locks (unnecessary contention), two-phase commit (overkill), updating
a duplicate rejection row (forbidden by append-only privileges).

**Consequences.** The repository is a narrow `Queryable` interface so unit
tests can drive every SQLSTATE branch with fakes; live integration tests prove
the real constraints, roles and concurrency. The partial index, check
constraint and rejection unique index are custom migration SQL (Prisma cannot
express them); the migration workflow is documented and `migrate dev` drift
behaviour is verified rather than assumed.

### 3. Strict parsing, canonicalization and content hash

**Decision.** The pipeline is ordered exactly as documented: trusted identity
→ body size → strict UTF-8 decode and depth scan → strict JSON parse → supported
`schemaVersion` → Ajv 2020-12 schema → semantic rules → source authorization →
normalize/redact/hash. The first failure determines the reason and no later
stage runs.

- Size: `Buffer` length > `MAX_EVENT_PAYLOAD_BYTES` (65,536) →
  `PAYLOAD_TOO_LARGE`; exactly the limit is accepted. The broker enforces a
  1 MiB maximum before delivery (decision 9), so a 65,537-byte body still
  reaches the service and is rejected here; a body above 1 MiB never reaches
  the consumer.
- Depth: a non-recursive scanner counts `{`/`[` outside JSON strings on the
  raw body and rejects depth > `MAX_EVENT_JSON_DEPTH` (32) before parsing;
  the root container is depth 1. Escaped quotes/backslashes and Unicode escapes
  are handled. Invalid UTF-8 is `MALFORMED_JSON`; decoding uses a fatal UTF-8
  decoder, never lossy `Buffer.toString`.
- Strict JSON: use the exact pinned `@humanwhocodes/momoa` parser in
  `mode: "json"` with trailing commas disallowed. Walk the AST before
  materializing values and reject:
  - duplicate object member names at any nesting level (including keys that
    decode to the same string through escapes);
  - invalid JSON syntax;
  - lone surrogates in strings or object keys (use `String.prototype
    .isWellFormed` on decoded values);
  - non-finite numeric values, including `1e400` parsing to `Infinity` and any
    `NaN`;
  - values that cannot be represented as JSON.
  Materialize into null-prototype objects/maps and never assign free-form keys
  into an object prototype. Plain `JSON.parse` is never the duplicate-key
  validator.
- Version: a string `schemaVersion` outside the schema's supported list →
  `UNSUPPORTED_SCHEMA_VERSION`. Missing/non-string version is a schema
  violation, because the body does not "declare" a version.
- Schema: load and compile the canonical
  `docs/schemas/event.v1.schema.json` at startup with Ajv 2020-12,
  `strict: true`, `allErrors: true`, formats enabled; startup fails if the
  file is missing or does not compile. Rejection detail is reduced to
  `{path, keyword}` (bounded count/length), never submitted values.
- Semantics: `batch.sequence < batch.total`, batch fields present together,
  and canonical lowercase UUIDs (the schema pattern already rejects other
  spellings; the service rejects rather than rewrites).
- Timestamps: normalize `occurredAt` to UTC with exactly six fractional
  digits, truncating digits beyond microseconds. Equivalent inputs such as
  `.1Z` and `.100000Z`, or `+03:30` and its UTC instant, produce one canonical
  form. The normalized string is stored in the event and cast to `timestamptz`
  for the projection, preserving microseconds in PostgreSQL.
- Canonicalization: use the exact pinned `canonicalize@5.1.0` package. Do not
  implement a bespoke JCS canonicalizer. At installation time verify the exact
  version, lockfile integrity, Apache-2.0 license and available SLSA
  provenance evidence. Apply RFC 8785 behavior for `-0` → `0`, ECMAScript
  number serialization, UTF-16 object-key ordering and string escaping.
  Official RFC 8785 Appendix B vectors and project tests cover duplicate-key
  rejection, Unicode, numeric boundaries, property ordering and malformed
  input.
- Content hash: SHA-256 over the canonical event body after normalization,
  validation, redaction and removal of an unresolved identifier. Server-owned
  envelope fields (`receivedAt`, `redactedPaths`) are not hash inputs. R-05 is
  owner-approved for M2/v1: differences only in removed or masked values are
  equivalent, and the first successfully persisted event remains
  authoritative. This is a documented residual, not a claim that every
  original producer-payload difference is detectable.

**Rationale.** Fail-closed ordering prevents a malformed or hostile body from
reaching a later stage, and a canonical timestamp makes content hashes stable.
Strict parsing is separate from canonicalization: `canonicalize` cannot detect
duplicate keys because `JSON.parse` has already collapsed them. Rejecting
non-canonical UUIDs preserves the deduplication guarantee instead of silently
rewriting producer data. Loading the canonical file keeps one source of truth.

**Alternatives considered.** Parsing before the depth scan (stack risk),
`Buffer.toString` (lossy UTF-8), `JSON.parse` plus a reviver (a reviver cannot
reliably detect duplicate keys after collapse), Ajv coercion (would accept
non-contract values), rewriting UUIDs (hides producer defects and can merge
distinct identities), preserving input timestamp precision (unstable hashes),
a first-party JCS implementation (rejected by the owner in favour of the
vetted package).

**Consequences.** The deployment artifact must include the canonical schema
file (or set `EVENT_SCHEMA_PATH` to it); startup fails clearly otherwise. The
strict parser and canonicalizer are security-critical dependencies and are
pinned exactly; their tests are part of the coverage input.

### 4. Redaction

**Decision.** Redaction is a mandatory, non-switchable final gate.

- Scope: `change.before`, `change.after`, `change.attempted`, and `metadata`.
  Fixed contract fields are not key-masked.
- Matching: recursive object keys, case-insensitive, ignoring `_`, `-`, `.`;
  substring match for the long terms and exact match for the short terms
  documented in `docs/security.md §4`. The list is a reviewed code constant
  (configuration as code), not an environment switch.
- Action: replace the matched value of any type with `"[REDACTED]"`, keep the
  key, and record the RFC 6901 pointer in `redactedPaths`. Never retain or log
  the original value. Over-redaction is accepted.
- Unresolved actors: for `actor.type = UNRESOLVED`, remove
  `actor.identifier` from the accepted canonical event and record
  `/actor/identifier`. No HMAC is computed, read or stored; the nullable
  `actorIdentifierHmac` column remains null until T5 is signed off.
- Rejections: parseable object/array payloads undergo recursive masking across
  the entire structure before storage. When the payload has an `UNRESOLVED`
  actor with an identifier, or the actor type is missing/invalid so an
  established `USER`/`SERVICE` cannot be determined, that value is replaced
  with `"[REDACTED]"` even for `AUTHENTICATION` events (R-01). A payload
  labelled `USER`/`SERVICE` is treated as established and its identifier is
  not masked; this is the documented R-01 residual, not a claim that every
  typed password is detected. Scalar JSON payloads are hash-only
  (`redactedPayload = null`) because a scalar cannot be key-masked; malformed,
  oversized and too-deep bodies are always hash-only.
- No value scanning: secrets under innocuous keys or in `error.message` are
  not detected; producers own sanitization. No log or metric claims otherwise.

**Rationale.** Key-based masking is the documented, reviewable policy.
Removing the unresolved identifier is the only safe option while T5 is open;
masking it in rejections satisfies R-01 without inventing an HMAC scheme.
Hash-only scalars avoid persisting arbitrary raw strings that have no keys to
mask.

**Alternatives considered.** Value/entropy scanning (unreliable, not
documented), an external deny-list file (extra failure modes; deferred),
masking instead of removing the accepted unresolved identifier (keeps the
plaintext in the canonical event), HMAC (T5 unsigned).

**Consequences.** Accepted events with an unresolved actor cannot be looked up
by identifier until T5. A deny-list change alters hashes for redelivered
events under the owner-approved R-05 semantics and can therefore produce a
false conflict for an otherwise identical original payload; stored data is
unaffected. This operational residual is documented.

### 5. Producer identity, broker accounts and registry

**Decision.** M2 uses the development-only validated-`user_id` mechanism from
`docs/messaging.md §7`. The consumer reads the broker-set `user_id` from the
delivery properties before parsing the body. Missing/empty → rejection
`MISSING_PRODUCER_IDENTITY`; not in the registry → `UNKNOWN_PRODUCER`; a
`user_id` that differs from the authenticated connection username is refused
by the broker and never reaches the service. A static JSON registry maps each
broker user to exactly one `producerId` and a set of allowed
`(source.product, source.environment)` pairs. The registry is validated at
startup (unique broker user and producer IDs, product pattern, environment
enum, no unknown fields); a missing or invalid file fails startup.

**Accounts.** The development broker has three dedicated accounts:

| Account | Purpose | Permissions | Tags |
|---|---|---|---|
| `audit-bootstrap` | One-time topology and account provisioning only | Administrative topology/account management in the development vhost | `administrator`; never `impersonator` |
| `audit-producer-dev` | Synthetic producer publishing only | `write` on exchange `audit.events`; no `read` or `configure` | None |
| `audit-consumer-dev` | Runtime ingestion consumer | `read` on exchange `audit.events` and queue `audit.events.ingest`; no `write` or `configure` | None |

The runtime consumer never connects as `audit-bootstrap` or any
administrator. The synthetic producer never uses the bootstrap account. The
bootstrap account is used only by the provisioning script and is not shipped
as a runtime credential. No account carries the `impersonator` tag. The
producer always sets `user_id`; RabbitMQ validates it against the authenticated
connection username. Missing, forged, unknown and mismatching identities are
rejected as specified.

`source.*` is a claim, never identity: after schema/semantic validation it
must match an allowed pair, otherwise `PRODUCT_NOT_AUTHORIZED`. Batches are
namespaced by the trusted `producerId`.

**Fail-closed guards.** `NODE_ENV=production` with a development-only registry
fails startup. M2 has no production identity mechanism; a registry that claims
to be non-development also fails startup with a clear "T1 not implemented"
error. No log or metric claims a production authentication decision.

**Rationale.** The broker is the only producer trust anchor available while
T1 is open; Keycloak authenticates REST consumers, not producers. The registry
turns a broker identity into the producer namespace used by dedupe, batches and
conflict detection. Dedicated accounts make the forged-`user_id` and
permission-boundary tests meaningful; using an administrator for the consumer
would give the ingestion process powers it never needs.

**Alternatives considered.** Topic authorization by routing-key suffix (the
documented T1 alternative; changes the topology and is not chosen), body
claims (untrusted), Keycloak (wrong boundary), the shared administrator account
as producer or consumer (rejected least-privilege failure), one shared account
for producer and consumer (rejected: breaks the publisher/consumer boundary).

**Consequences.** The development mechanism is not production-ready; T1
remains a production blocker. Federation must stay disabled. Production
account provisioning, vhost topology and credential management remain
operations decisions (T1, O4).

### 6. Rejection store, budgets and the stable rejection key

**Decision.** Every classified rejection is written to `ingestion_rejections`
before acknowledgement, with one of the 12 documented reasons and only the
safe metadata in `docs/data-model.md §3`. `eventId` is stored only when it is
a canonical UUID; `batchId` only when it is a valid UUID; `bodySha256` and
`bodySize` are always present. `detail` is bounded sanitized validator output.
`redactedPayload` follows decision 4. A rejection insert failure of any kind
means no acknowledgement and the pause path.

**Stable rejection key.** The service computes a 32-byte `rejectionKey` with
SHA-256 over the following unambiguous byte string:

```
domain             = UTF-8("audit-rejection:v1")
principalComponent = 0x01 || uint32BE(len(principalUtf8)) || principalUtf8
                     when the broker-validated principal is present
                   = 0x02
                     when it is missing
messageIdComponent = 0x01 || uint32BE(len(messageIdUtf8)) || messageIdUtf8
                     when the AMQP messageId is present
                   = 0x02
                     when it is missing (content-level fallback)
rawBodySha256      = the 32-byte SHA-256 digest of the raw body bytes

rejectionKey = SHA-256(domain || principalComponent ||
                       messageIdComponent || rawBodySha256)
```

`uint32BE` is an unsigned 32-bit big-endian byte length of the UTF-8 encoding.
The fixed domain separator and the explicit `0x01`/`0x02` tags make the
encoding unambiguous; arbitrary strings are never concatenated without a
length or tag. `reason` is stored diagnostic information and is **not** part
of the key: a classification change between software versions must not create
another rejection row. The first stored row remains authoritative; the service
does not update it.

- The unique constraint is on `rejectionKey`; the insert uses
  `ON CONFLICT ("rejectionKey") DO NOTHING`.
- A duplicate rejection may be acknowledged only after the existing durable
  row is confirmed by key. The row/byte budget increments only when a new row
  is inserted.
- Repeated delivery of the same trusted principal, message ID and exact body
  resolves to one row.
- Distinct messages with the same body but different message IDs remain
  distinct.
- For a missing message ID, the `0x02` content-level fallback uses the trusted
  principal and raw-body digest; identical bodies from the same principal
  collapse. Per-attempt accounting is not claimed for that fallback.
- For a missing principal, the `0x02` principal component is used; the same
  documented collapse applies. The service does not invent an identity.
- Raw payload bytes are never stored. The raw-body SHA-256 fingerprint is
  retained for evidence and idempotency; access is restricted to ingestion and
  operations, and it is never exposed through the query API or application
  logs.

**Budgets.** Budgets are configuration, not hardcoded business limits.
Development placeholders (rows, bytes, writes/second) live in `.env.example`
and are labelled development-only; production must supply explicit values. The
byte budget means cumulative original raw rejected-body bytes (`bodySize`), not
physical database footprint; a separate row count bounds rows. The single M2
consumer seeds an in-process counter from the database at startup, increments
it only after a new rejection row is stored, and periodically re-seeds it.
Duplicates never increment either counter. Row/byte hard limits pause
ingestion; the write-rate token bucket pauses briefly until the next refill.
The budget is global, so one producer can pause every producer; no per-producer
isolation is claimed (R-02). The counter is single-instance accounting, not a
distributed quota; this limitation is documented and revisited with T6/R-02.

**Hard-budget recovery.** When the hard budget is reached the consumer pauses
and leaves unacknowledged messages in the broker. M2 has no archival job, no
runtime budget-control API and no automatic deletion, budget increase or
auto-resume. Recovery is operator-driven: raise the configured budget and
recreate the consumer process. On startup the process recalculates existing
rows and raw rejected-body bytes from the durable store; it subscribes and
drains the backlog only if the new limits permit. If usage still exceeds the
limits, it remains paused. Events and rejections are deduplicated by their
existing keys during the drain.

**Rationale.** A rejection store is safer than raw DLQ payloads, but it must
not become an unbounded or unredacted sink. Pausing without acknowledgement
preserves evidence and applies backpressure end to end. In-process accounting
is sufficient for the single development consumer and avoids a mutable derived
table. The stable key prevents ordinary AMQP redelivery from inflating storage
or counts.

**Alternatives considered.** A database trigger/quota table (mutable state,
contention), an external quota service (out of scope), unbounded storage
(unsafe), dropping rejections when the budget is reached (loses evidence),
including `reason` in the key (a software classification change would create a
second row), concatenating unlabelled strings (ambiguous keys).

**Consequences.** With multiple replicas, each replica's counter is local; a
shared quota needs a later decision. The missing-message-ID fallback collapses
identical bodies from one principal and is documented. The rejection key is a
fingerprint, not a secret; it is not exposed unnecessarily.

### 7. RFC 8785 canonicalization

**Decision.** Use the exact pinned `canonicalize@5.1.0` package for RFC 8785
JSON Canonicalization. Do not implement a bespoke canonicalizer. At
installation time verify the exact version, lockfile integrity, Apache-2.0
license and available SLSA provenance evidence. Compute SHA-256 over the
canonical event after normalization, validation, redaction and removal of an
unresolved identifier; store the 32-byte digest in `contentHash`.

The package does not replace strict parsing. `@humanwhocodes/momoa` (exact
version pinned) performs strict JSON parsing and duplicate-key/lone-surrogate/
non-finite validation before any value reaches `canonicalize`. Official RFC
8785 Appendix B vectors and project tests cover negative zero, ECMAScript
number serialization, UTF-16 key ordering, string escaping, duplicate keys,
Unicode, numeric boundaries, property ordering and malformed input.

**Rationale.** Hash stability is a security property of conflict detection. A
vetted, version-pinned implementation with provenance evidence is preferable
to a bespoke parser/canonicalizer, and strict parsing remains a separate
mandatory stage because canonicalization cannot detect duplicate keys after
`JSON.parse` has collapsed them.

**Alternatives considered.** A first-party canonicalizer (rejected by the
owner), `json-canonicalize` (not selected), `fast-json-stable-stringify`
(stable key order but not JCS number/string rules), hashing the raw body
(whitespace and key order would cause false conflicts).

**Consequences.** The package and parser are supply-chain dependencies and are
pinned exactly; their versions, integrity and provenance are verified before
installation. The hash is over the redacted canonical event, so differences
only in masked values or an unresolved identifier hash identically under the
owner-approved R-05 semantics.

### 8. Synthetic producer

**Decision.** Implement the synthetic producer's publish-lifecycle state
machine (confirm/return correlation, timeout, retry, backpressure and
mandatory-routing handling) in a covered, injectable
`apps/api/src/producer` module. The thin CLI/test harness lives under
`apps/api/test/support` and `apps/api/scripts` (not shipped in `dist`) and
delegates to that module. Each logical publication gets a UUID AMQP
`messageId` generated once and preserved across retries; the contract
`eventId` is also preserved across retries. It publishes persistent messages
(`deliveryMode = 2`), `mandatory = true`, `contentType = application/json`,
and `user_id = authenticated username`. It uses a confirm channel, correlates
returns and confirms by `messageId`, treats a return, a negative confirm, a
channel error, or a confirm timeout as a publish failure, and retries with the
same `eventId`, `messageId` and body. It waits for `drain` when `publish`
signals backpressure.

The CLI publishes one fixture event to the configured exchange/routing key and
exits non-zero on failure. It connects only as `audit-producer-dev`. The broker
bootstrap script creates `audit-bootstrap`, `audit-producer-dev` and
`audit-consumer-dev`, provisions the topology and permissions, and never adds
the `impersonator` tag.

**Rationale.** The producer is part of the tested contract, not an
afterthought: the mandatory cases require confirms, returns, timeouts,
permission boundaries and forged-identity refusal. Keeping it outside `src`
makes clear it is not a production artifact; its behaviour is still covered by
unit and integration tests.

**Alternatives considered.** Fire-and-forget publish (unsafe), a service-side
publisher endpoint (T4, out of scope), a transactional outbox (producer
responsibility, O5), using the administrator account or a shared
producer/consumer account (rejected least-privilege failure).

**Consequences.** The publish-lifecycle state machine is production-shaped
code in the covered `apps/api/src` input; only the thin CLI/test wrappers are
outside the production coverage input. The production identity guard and the
consumer remain fully covered. The test suite requires the bootstrap script to
have run.

### 9. Configuration, topology and infrastructure guards

**Decision.** Extend the typed environment with all ingestion, AMQP, registry,
account, limit, retry, probe and rejection-budget settings. Secrets and
deployment locations are required; tuning values have documented development
defaults, and production fails closed on missing queue bounds/budgets, a
quorum group size below 3 or even, a development-only registry, development
broker accounts, or a development database bootstrap privilege.

The bootstrap provisions a durable topic exchange `audit.events`, a durable
quorum ingest queue bound to `audit.event.v1`, and a durable DLX/DLQ pair.
Ingest queue arguments: `x-queue-type = quorum`,
`x-quorum-initial-group-size` (1 only with the explicit development setting;
default 3), `x-delivery-limit` (default 20), `x-dead-letter-exchange`,
`x-dead-letter-routing-key`, `x-dead-letter-strategy = at-least-once`,
`x-overflow = reject-publish`, and configured `x-max-length` /
`x-max-length-bytes` (development placeholders; required in production). The
DLX is a durable fanout exchange; the DLQ is a durable quorum queue with no
TTL (T6 open). A missing/mismatched exchange or queue fails startup with a
clear error; the service never deletes or recreates a queue automatically.
The consumer verifies passively; it does not declare or bind.

**Broker maximum message size.** RabbitMQ `max_message_size = 1048576`
(1 MiB). This is a broker-level setting, not a per-queue or per-vhost setting.
It bounds what the consumer can be asked to buffer. The application event limit
remains 65,536 bytes; a 65,537-byte body is delivered and rejected by
application validation, while a body above 1 MiB is refused by the broker
before consumer delivery. The integration test SHALL verify the effective
broker value through broker diagnostics or the management API, not only the
documentation. The residual interval between 64 KiB and 1 MiB is documented:
such bodies are delivered and rejected by the service after buffering, but the
buffer is bounded at 1 MiB. The Compose/RabbitMQ configuration change is
deferred to implementation; this specification does not edit infrastructure.

**Database roles and connections.** `prisma.config.ts` requires
`DATABASE_MIGRATION_URL` for CLI migration commands and fails clearly if it is
absent; it does not fall back to `DATABASE_URL`. The runtime client uses
`DATABASE_URL` only. A bootstrap script creates `audit_migrator` (owner/DDL,
dev `CREATEDB` for the shadow database) and `audit_app` (`INSERT`/`SELECT`
only) idempotently; it never drops a database or volume. The PostgreSQL
bootstrap principal is the operator-only development `POSTGRES_USER` from the
project Compose file (or an equivalent operations-supplied bootstrap principal
in production); it is never a runtime or migration credential.
`NODE_ENV=production` refuses the development `CREATEDB` grant. The runtime
service uses only the restricted `audit_app` connection; migrations use only
the `audit_migrator` connection; no runtime service receives migration
privileges. `audit_archiver` is deferred to the archival milestone.

**Operator-only credentials.** `AMQP_BOOTSTRAP_URL`,
`RABBITMQ_MANAGEMENT_URL`, `AMQP_PRODUCER_URL` (synthetic-producer test
credential), `POSTGRES_USER`, `RABBITMQ_DEFAULT_USER`,
`RABBITMQ_DEFAULT_PASS` and the PostgreSQL bootstrap credential are
operator/test-only inputs. They SHALL NOT be declared or read by the runtime
environment schema, SHALL NOT be part of the runtime `.env`, and SHALL NOT be
available to the consumer. The runtime configuration loader rejects or ignores
them; a separate operator/test environment or documented shell is used for
bootstrap and the synthetic producer. A test inspects the runtime
`process.env`, not only the typed config, and proves the runtime cannot read
them.

**Runtime identity guard.** The runtime `DATABASE_URL` username SHALL be
exactly `audit_app`, never `POSTGRES_USER`, `audit_migrator` or another
superuser/operator identity. The runtime `AMQP_CONSUMER_URL` username SHALL be
exactly `audit-consumer-dev`, never `audit-bootstrap`, `audit-producer-dev`,
`RABBITMQ_DEFAULT_USER` or another administrator identity. Startup SHALL
reject any other username. The development Compose `audit` superuser and
default broker administrator remain operator-only; they are not runtime
credentials. The actual `.env` split is implementation work (task 1.3); this
specification does not edit it.

**Reason.** The documented topology has several mutually dependent arguments;
a missing/mismatched topology must fail rather than silently fall back to
weaker dead-lettering. Separating provisioning from runtime keeps
topology-modification power out of the consumer. The role split is part of the
security architecture and is cheap to establish with the first migration. The
broker-level size bound closes the gap between the 64 KiB application rule and
the broker's default buffer size.

**Alternatives considered.** Classic queues (no delivery limit/replication),
`drop-head` overflow (silent loss), auto-delete queues (data loss), runtime
topology declaration (requires `configure`), running migrations as the
application role (violates append-only), an init SQL script only (does not
apply to the existing volume), leaving the broker default message size
(rejected: unbounded relative to the application limit).

**Consequences.** The development broker must have `stream_queue` enabled
(verified). Queue-argument changes require an owner-approved operations step;
they cannot be applied by restarting the service. The 1 MiB setting is global
to the broker; a future per-vhost or per-queue policy is not claimed.

### 10. Observability

**Decision.** Replace the M1 placeholder counters with the documented metrics:
`audit_ingest_messages_total{result}`, `audit_ingest_rejections_total{reason}`,
`audit_ingest_paused`, `audit_ingest_dependency_outages_total`,
`audit_ingest_processing_seconds`, `audit_event_receipt_lag_seconds`,
`audit_redactions_total`, `audit_rejection_store_rows`,
`audit_rejection_store_budget_ratio`, `audit_ingest_rejection_duplicates_total`,
`audit_ingest_connection_loss_redeliveries_total` and
`audit_ingest_delivery_count` (bounded histogram). Labels are bounded enums; no
producer identifier is a label. Conflicts emit a structured security-alert log
and the rejection counter; DLQ arrivals are observable through RabbitMQ's
Prometheus endpoint and a documented alert rule. The service does not run a
DLQ consumer. An alert fires before messages approach the configured delivery
limit; the threshold is a documented development default (proposed 80% of the
limit) and remains a T9 numeric setting, not a production value.

**Rationale.** These names are already the operational contract in
`docs/messaging.md §9`. Bounded labels prevent cardinality explosions. The
development stack has no alerting backend, so the honest deliverable is the
signal plus a documented rule, not a claimed pager integration.

**Alternatives considered.** Per-producer labels (unbounded), a service-side
DLQ poller (extra scope; T6), keeping the M1 placeholder names (inconsistent
with the documented contract), claiming delivery-count observability without a
metric.

**Consequences.** `/metrics` remains unauthenticated and network-restricted,
as in M1. Alert routing is an operations task, documented in the runbook.

### 11. Testing and coverage boundaries

**Decision.** Put all production logic behind narrow interfaces (`Queryable`,
AMQP channel/connection, clock/sleeper, registry, schema loader, metrics) so
unit tests can drive every branch with fakes and fake timers. Add
property-based tests with `fast-check` for the depth scanner, strict parser
invariants, redaction, canonicalization, timestamp normalization,
classification order and hash stability. Add live integration tests under
`apps/api/test/integration` for the mandatory cases; they require
`RUN_INTEGRATION=1`, validate that `DATABASE_URL`/`AMQP_URL` point at the
project Compose services, and skip with a clear message otherwise. Outage
tests that stop `audit-postgres` run in a dedicated serial script and always
restart it in `finally`. Broker-account permission tests use the real
management API and real broker accounts, not mocked authorization decisions.

Coverage remains 100% statements/lines/functions/branches globally and per
file, measured from `dist-test`, with no new exclusions. The coverage input is
every first-party production backend source file under `apps/api/src`; test
support and development scripts under `apps/api/test/support` and
`apps/api/scripts` are not production runtime and are outside the production
coverage input. All policy, guard, permission and provisioning decisions
(including the production `CREATEDB` refusal and broker-account checks) SHALL
be implemented in covered `apps/api/src` modules; the scripts and test support
are thin CLI wrappers with no uncovered decision branches. This is an explicit,
explained boundary, not a hidden coverage gap: no production source file is
excluded, and no coverage-ignore comment or temporary threshold reduction is
permitted. The M1 CI coverage job remains mandatory and SHALL NOT be removed or
weakened by M2. A mutation-testing review covers the critical predicates
(redaction matching, unresolved-identifier removal, dedupe classification,
rejection-key construction, batch R-06 re-check, canonical UUID/timestamp
checks); any surviving mutant is closed or documented.

**Rationale.** The coverage gate is only meaningful if it does not depend on
Docker; unit tests with fakes cover branches deterministically, while live
tests prove the real broker/database semantics. Property tests target the
security-critical transformations that example-based tests miss.

**Alternatives considered.** Integration-only coverage (slow, flaky, skipped
on machines without Docker), lowering thresholds (forbidden), excluding hard
files (forbidden), mocking the entire repository (would not prove SQL
constraints).

**Consequences.** Some production interfaces exist mainly for testability;
they must remain small and honest. The live suite is additional evidence, not
the coverage source.

## Mandatory M2 verification matrix

The matrix maps every mandatory case from the M2 request to the spec scenario
and the evidence that will close it. "Unit" means deterministic Vitest with
fakes; "integration" means the live project Compose services.

| # | Mandatory case | Spec scenario(s) | Evidence |
|---|---|---|---|
| 1 | Persistent publishing | `audit-event-ingestion` / Confirmed publish | Unit asserts `deliveryMode=2`; integration asserts a stored event and (dedicated test) survival across a project-broker restart |
| 2 | Mandatory routing | Synthetic producer publish lifecycle / Returned unroutable message | Integration publishes to an unbound key and observes a return; no event stored |
| 3 | Publisher confirms | Confirmed publish; Queue overflow rejects the publish | Integration positive confirm; dedicated small test queue produces a negative confirm |
| 4 | Returned messages | Returned unroutable message; Confirm timeout | Integration return; unit return-before-confirm ordering and timeout with fake timers |
| 5 | Least-privilege accounts | Least-privilege broker accounts / all scenarios | Integration management-API assertions: producer cannot consume, consumer cannot publish/administer, no `impersonator`, bootstrap not used at runtime |
| 6 | Broker-validated development identity | Broker-validated identity; Forged/missing/unknown/mismatching identity | Integration: dedicated account publishes, forged `user_id` is refused, missing `user_id` is rejected `MISSING_PRODUCER_IDENTITY`, unknown identity `UNKNOWN_PRODUCER` |
| 7 | Ack only after durable persistence | Acknowledge only after durable persistence / all scenarios | Unit fake channel asserts no ack before the repository resolves and no ack on rollback; integration commits then closes without ack and observes a duplicate on redelivery |
| 8 | PostgreSQL outage and recovery | Dependency-outage pause and recovery / PostgreSQL scenarios | Unit state-machine test with a controllable failing pool; serial integration stops `audit-postgres`, asserts paused/no ack/backlog, restarts and asserts recovery |
| 9 | Rejection-store outage | Dependency-outage pause and recovery / Rejection store unavailable | Unit controllable insert failure pauses without ack; integration verifies backlog and recovery |
| 10 | Broker outage and reconnect | Broker outage and reconnect / all scenarios | Integration restarts the project broker; verifies no ack before persistence, passive re-verification, resubscribe, redelivery classification and connection-loss metrics |
| 11 | Topology mismatch | Pre-provisioned durable broker topology / Existing topology does not match | Integration creates a mismatched queue in a dedicated test vhost/queue; startup fails without deletion/recreation; operator repair restores startup |
| 12 | Hard rejection budget | Rejection store / hard budget; operator recovery | Unit budget exhaustion pauses; integration reaches the hard limit, asserts no ack, no auto-delete/increase, then raises the budget and verifies resume |
| 13 | Delivery limit and DLQ | Delivery-limit DLQ safety net / both scenarios | Integration uses a dedicated quorum queue with a low delivery limit and a test consumer that increments delivery count; asserts DLQ arrival and that classified rejections never reach it; alert rule fires before the limit |
| 14 | Valid, schema-invalid, malformed, oversized, deep events | Validation / size, parse, version, schema, semantics | Unit matrix at every boundary (65,536/65,537 bytes, depth 32/33, invalid UTF-8, unknown properties at schema-constrained levels, category/action, success+error, unresolved+id, overlong message, free-form keys accepted/masked); integration end-to-end for one of each |
| 15 | Strict parsing | Validation / strict JSON parsing | Unit/integration: duplicate keys at depth, lone surrogates in keys/values, `1e400`, invalid UTF-8 and invalid syntax are rejected before canonicalization |
| 16 | Sensitive values in normal and innocently named auth fields | Redaction / recursive masking, R-01 rejection protection, no value scanning | Unit/integration fixtures: deny-list keys at depth and case/separator variants are masked; an `UNRESOLVED` `actor.identifier` is removed from accepted events and masked in rejected AUTHENTICATION payloads (R-01); an innocuous-key secret is asserted **not** detected |
| 17 | Unparseable rejected payload | Rejection store / hash-only payloads; Rejection payload protection | Integration stores `redactedPayload = null` with `bodySha256`/`bodySize` for malformed/oversized/too-deep bodies; no raw bytes in DB or logs |
| 18 | Idempotent rejection persistence | Rejection store / stable rejection key; same delivery stored once | Unit/integration: same principal + messageId + exact body → one row; duplicate acknowledged after read-back; budget not double-counted; concurrent inserts produce one row |
| 19 | Rejection key distinctions | Rejection store / distinct messages; missing message ID fallback | Integration: same body with different message IDs → two rows; missing message ID + same principal + same body → one row and documented collapse; classification change does not create a new row |
| 20 | Same-content and different-content duplicates | Persistence / idempotent duplicate; conflict | Integration same `eventId` + same hash → one row/duplicate; different hash → `CONFLICTING_EVENT_ID`, original unchanged |
| 21 | Concurrent duplicates | Persistence / concurrent identical and conflicting deliveries | Integration two connections race; exactly one row; loser classified duplicate or conflict |
| 22 | UUID canonicalization | Validation / non-canonical UUID rejected | Unit uppercase/`urn:uuid:`/malformed variants → `SCHEMA_VIOLATION`; canonical stored unchanged |
| 23 | Database uniqueness | Persistence / append-only model | Integration catalog assertions: unique `eventId`, partial batch index, check constraint, unique `rejectionKey`; duplicate inserts fail |
| 24 | Duplicate batch positions | Persistence / duplicate position | Integration second event, different `eventId`, same `(producerId,batchId,sequence)` → `DUPLICATE_BATCH_SEQUENCE`; original unchanged |
| 25 | Concurrent same sequence | Persistence / concurrent same position | Integration two different events race for one position; one stored, other `DUPLICATE_BATCH_SEQUENCE`; R-06 duplicate case classified as duplicate, not integrity error |
| 26 | Expected counts | Persistence / batch counts remain exact | Integration aggregate count of stored items + attributed rejections matches expected outcomes; duplicate rejection does not inflate |
| 27 | Producer namespaces | Producer identity / batches are namespaced | Integration two producers use the same `batchId`/sequence; both positions store independently |
| 28 | Recoverable batch identity | Rejection store / batch identity is recoverable | Integration a rejected parsed payload with a valid `batchId` stores it; an unparseable body stores null |
| 29 | Broker maximum message size | Audit-event-ingestion / Broker-enforced message-size bound | Integration: 65,537-byte body delivered and rejected by application validation; body above 1 MiB refused by the broker before delivery; no application rejection row for the broker-refused body |
| 30 | Contract unchanged | — | `pnpm contract` (schema/OpenAPI lint, bundle, cross-contract, 26 tests) stays green |
| 31 | 100% coverage | — | `pnpm -C apps/api test:coverage` reports 100% global and per file; no production source excluded and no new exclusion/ignore |
| 32 | Migration privileges and rollback safety | Persistence / runtime and migration credentials; commit/rollback | Integration: `audit_app` cannot DDL/UPDATE/DELETE; runtime has no migration credentials; additive migration failure leaves existing data/volumes/broker messages intact; no destructive down migration |

**Task traceability.** Rows 1–4 map to tasks 6.5 and 7.10; rows 5–6 to
6.2/6.6; row 7 to 7.11; rows 8–9 to 7.4/7.5/7.16; row 10 to 7.6; row 11 to 7.8;
row 12 to 5.6/7.7; row 13 to 7.9; rows 14–15 to 2.1–2.7 and 7.12; row 16 to
3.1–3.4 and 7.13; row 17 to 5.1/5.5; rows 18–19 to 4.7, 4.12, 4.13 and 7.15;
rows 20–21 to 7.1; row 22 to 2.4; row 23 to 4.2/4.8; rows 24–26 to 7.2; rows
27–28 to 4.9/4.10; row 29 to 6.7; row 30 to 9.3; row 31 to 9.1; row 32 to 4.4/4.16 and 9.5.

## Risks / Trade-offs

- **The validated-`user_id` mechanism is unproven until the live test.** →
  The forged-identity, missing-identity, unknown-identity and permission-boundary
  integration tests are mandatory; a failure blocks M2 rather than being worked
  around. T1 remains a production blocker.
- **The consumer verifies topology with read-only permissions.** → Passive
  verification proves existence and queue properties; binding correctness is
  provisioned and verified by the bootstrap integration test. A missing or
  mismatched topology fails startup; the consumer never repairs it.
- **Queue-argument changes are immutable on an existing broker.** → Fail
  startup on mismatch; document the owner-approved operations step; never
  auto-delete a queue or volume.
- **Prisma cannot express the partial index, check constraint or rejection
  unique index.** → Custom migration SQL, `migrate deploy` for application, and
  a verified drift workflow. If Prisma reports unavoidable drift, the owner is
  asked before any reset; the equivalent full unique index with PostgreSQL
  `NULLS DISTINCT` is the documented fallback, not a silent change.
- **Single-instance rejection budget accounting is not a distributed quota.**
  → Documented limitation; row/byte hard limits still protect the development
  instance; revisit with T6/R-02.
- **The missing-message-ID rejection fallback collapses identical bodies from
  one principal; when the principal is also missing, it can collapse identical
  bodies across different unattributed publishers.** → Explicitly marked
  `0x02` content fallback; attribution is not claimed, per-attempt accounting
  is not claimed, and the collapse is documented and tested.
- **Raw-body SHA-256 fingerprints are retained for evidence/idempotency.** →
  Access is restricted to ingestion/operations; they are never exposed through
  the query API or application logs; they are not a secret and are not used as
  an authentication token.
- **Repeated connection loss during a long outage can exhaust the delivery
  limit and dead-letter backlog messages.** → `nack(requeue=true)` is used for
  dependency pause (no delivery-count increment on 4.4.1); the connection is
  not closed while holding messages; connection-loss redeliveries and delivery
  counts are metricized and alert before the limit. The residual risk is
  documented.
- **The broker maximum is global, not per-queue.** → 1 MiB bounds the consumer
  buffer; the 64 KiB–1 MiB interval is delivered and rejected by application
  validation. Documented residual; a future per-vhost policy is not claimed.
- **R-05 is a privacy/integrity trade-off.** → Owner-approved; the residual
  (differences exclusively in removed values are not detectable) is documented.
  This does not approve HMAC or close T5.
- **No value scanning.** → Documented residual risk; the innocuously named
  auth-field test asserts the limitation instead of pretending detection.
- **No alerting backend exists.** → The service emits bounded metrics and
  structured alert logs; the runbook documents the Prometheus rules. No pager
  integration is claimed.

## Migration Plan

1. Add exact dependencies (`amqplib`, `pg`, `canonicalize@5.1.0`,
   `@humanwhocodes/momoa` exact version, types, `fast-check`) and scripts; run
   a frozen install and typecheck.
2. Extend typed environment validation and `.env.example`; correct the stale
   role-milestone comment. No real secrets.
3. Add the Prisma models/enums and the initial migration (tables, indexes,
   partial unique batch index, check constraint, unique `rejectionKey`,
   grants). Add the idempotent role bootstrap script and point
   `prisma.config.ts` at `DATABASE_MIGRATION_URL` for CLI commands.
4. Apply the migration as `audit_migrator` with `prisma migrate deploy`;
   verify the app role has `INSERT`/`SELECT` only and cannot `UPDATE`,
   `DELETE` or run DDL. Verify production refuses the development `CREATEDB`
   grant. No database or volume is dropped.
5. Add the broker bootstrap script that creates `audit-bootstrap`,
   `audit-producer-dev` and `audit-consumer-dev`, provisions the topology and
   permissions, and never adds `impersonator`; add the development registry.
6. Start the consumer, passively verify the topology, and publish one
   synthetic event; verify store → ack → metrics (the vertical slice).
7. Add the failure paths and the full mandatory-case suite; configure and test
   the 1 MiB broker maximum; run coverage, lint, typecheck and the contract
   suite.
8. Synchronize the canonical documentation for `rejectionKey`, the
   owner-approved R-05 semantics, the M2 R-01 masking mitigation and the
   deferred `audit_archiver` role; keep all 12 ADRs Proposed.
9. Obtain independent QA and security reviews; address findings before M2
   acceptance.

**Rollback.** Stop the consumer; the migration is additive (new tables/types).
Rolling back the application leaves the tables in place; no destructive down
migration is written. Dropping the tables, deleting the queue or deleting the
volume requires explicit owner approval. A rollback must not acknowledge or
discard messages that are not stored.

## Open questions and external dependencies

None of these is resolved by M2. They are external decisions that M2 must not
pre-empt: M2 uses the documented development-only behaviour or the documented
recommendation, and if the owner decides differently the affected task is
revised before implementation.

| Item | M2 stance | Remains |
|---|---|---|
| T1 producer authentication | Development-only validated `user_id` + static registry + dedicated accounts; production fails closed | Production blocker |
| T5 HMAC identifiers | Not implemented; unresolved identifiers removed/masked; no HMAC column value | Production blocker |
| R-01 rejected identifiers | Authentication-specific masking of `/actor/identifier` in parseable rejected payloads | Final treatment with T5 |
| R-02 rejection blast radius | Global budget/pause; no per-producer isolation claim | Open |
| R-03 post-commit durability | Ack after commit only; no durability claim beyond the configured PostgreSQL deployment | With T7 |
| T6/T9 queue and rejection budgets | Development-only placeholders; production requires explicit values | Open |
| O6 peak throughput / max batch size | No capacity or maximum-batch claim | Open |
| R-05 hash input | Owner-approved for M2/v1: hash after redaction/removal; first persisted event authoritative; documented residual | Decided 2026-12-06 for M2/v1 |
| R-06 concurrent batch duplicate | Re-check `eventId` before `DUPLICATE_BATCH_SEQUENCE` | Recommended handling, not a decision |
| C-06 broker maximum message size | Owner-approved 1 MiB broker-level; app limit 64 KiB; residual interval documented | Decided 2026-12-06 for M2 |
| O4 environments / T7 backup | No environment taxonomy or RPO/RTO claim | Open |
| O5 transactional outbox | Producer responsibility, not implemented | Open |
| T10/T13 toolchain/naming | Unchanged | Open |
| Integration tests in CI | Not added; local Compose suite is the M2 evidence | Deferred |
