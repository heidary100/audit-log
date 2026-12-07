# Proposed Data Model

> **Document status:** Proposed — authoritative for tables, constraints,
> the insert flow, the batch-derivation algorithm and database roles. Last
> revised 2026-12-07 (M2 implementation sync and M3 query-filter note:
> `actorIdentifier` is not a v1 filter; no schema change). The M2 Prisma model
> and raw SQL migration now implement this shape; all ADRs remain Proposed.

This is the storage shape that the Prisma schema will express in Phase 3.
The producer contract is [event-contract.md](event-contract.md); this
document defines what the service **stores**, including server-owned
fields.

## 1. Design principles

- **Append-only:** both tables accept `INSERT`/`SELECT` only for the
  application role ([security.md §3](security.md)). There is **no mutable
  derived table**: the Phase 1 `batch_summaries` table is removed; batch
  results are computed at query time (§4).
- **Idempotency in the database:** deduplication is enforced by a unique
  constraint, not by application caches.
- **Canonical event + projections:** the validated, UTC-normalized, redacted
  event is stored whole as `jsonb`; frequently filtered fields are copied into
  typed columns in the same `INSERT`, from the same in-memory object, so they
  cannot diverge. Fields added by a future supported minor version are kept
  in the canonical `event` without a migration; they become filterable only
  if a column is added deliberately.
- **Two clocks:** `occurredAt` (producer, untrusted) for chronology;
  `receivedAt` (database clock) for lifecycle and incremental traversal.
- **No partitioning in the MVP** (revisit with the archival design).

## 2. `audit_events` — one row per accepted event

| Column | Type | Notes |
|---|---|---|
| `id` | bigint identity, PK | Internal; tie-breaker for ordering and cursors; never exposed by the API |
| `eventId` | uuid, **unique** | Idempotency key |
| `producerId` | text, not null | Trusted producer identity resolved from the broker ([security.md §2](security.md)) |
| `receivedAt` | timestamptz, not null | Assigned from the database clock inside the insert transaction |
| `contentHash` | bytea (32), not null | SHA-256 of the RFC 8785 (JCS) serialization of the canonical event; detects conflicting reuse of an `eventId` |
| `schemaVersion` | text | Declared minor version |
| `event` | jsonb, not null | Canonical validated, normalized, redacted event (what the API returns as `event`) |
| `redactedPaths` | text[], not null, default `{}` | RFC 6901 pointers (relative to `event`) of masked/replaced values; `redactionApplied` = non-empty |
| `occurredAt` | timestamptz | Projection of `event.occurredAt` (UTC, µs) |
| `category`, `action`, `outcome` | enums | Projections |
| `sourceProduct`, `sourceEnvironment` | text / enum | Projections of the **claimed** source |
| `actorType` | enum | Projection |
| `actorId` | text, nullable | Projection |
| `actorIdentifier` | text, nullable | Plaintext only for `USER`/`SERVICE` actors |
| `actorIdentifierHmac` | bytea, nullable | Future T5 keyed lookup value for `UNRESOLVED` actors ([security.md §5](security.md)); not exposed in v1. **M2/M3: always NULL; T5 remains open.** |
| `entityType`, `entityId` | text, nullable | Projections |
| `requestId`, `correlationId` | text, nullable | Projections |
| `batchId` | uuid, nullable | Projection |
| `batchSequence`, `batchTotal` | int, nullable | Projections |

Snapshots, error details, `traceId`, IP address, user agent and `metadata`
live only in `event` (no columns until a filtering need is approved).

### Constraints and indexes (proposed; tuned during implementation)

| Constraint / index | Purpose |
|---|---|
| unique (`eventId`) | Idempotency; at most one stored row per `eventId` |
| unique (`producerId`, `batchId`, `batchSequence`) where `batchId` is not null | One item per batch position, per producer namespace |
| check `batchSequence < batchTotal` | Defence in depth for the semantic rule |
| check batch fields complete | When `batchId` is set: `batchSequence`/`batchTotal` non-null, sequence ≥ 0, total ≥ 1, sequence < total (M3 additive migration) |
| (`occurredAt` desc, `id` desc) | Default ordering and cursors |
| (`receivedAt`, `id`) | Incremental traversal; retention scans |
| (`producerId`, `batchId`) | Batch derivation |
| (`batchId`, `occurredAt` desc, `id` desc) | `batchId` query without `producerId`, preserving default ordering (M3 EXPLAIN-justified) |
| (`producerId`, `occurredAt`), (`sourceProduct`, `occurredAt`) | Per-producer / per-product queries |
| (`actorId`, `occurredAt`), (`actorIdentifier`, `occurredAt`), (`actorIdentifierHmac`, `occurredAt`) | Per-actor queries; attempted-identity lookup is not exposed in v1 (T5 deferred) |
| (`entityType`, `entityId`, `occurredAt`) | Per-entity history |
| (`action`, `occurredAt`), (`outcome`, `occurredAt`) | Filtered queries |
| (`requestId`), (`correlationId`) | Trace-back |

M3 additive migrations add the `(batchId, occurredAt DESC, id DESC)` query
index and the `audit_events_batch_fields_check` constraint (batch fields
complete/in-range when `batchId` is present). Both are additive and retain the
existing `batchSequence < batchTotal` check.

## 3. `ingestion_rejections` — one row per rejected message

Replaces "raw payloads in the dead-letter queue" for every rejection the
service can classify ([messaging.md §5](messaging.md)). The store never keeps
arbitrary raw request bytes, is bounded by configurable storage/rate budgets,
and has explicit retention ([security.md §4.1](security.md), §3.1 below).

| Column | Type | Notes |
|---|---|---|
| `id` | bigint identity, PK | |
| `receivedAt` | timestamptz | Database clock |
| `reason` | enum | See below |
| `detail` | text | Sanitized validator output (paths and keywords, never values) |
| `producerId` | text, nullable | When resolvable |
| `brokerUserId` | text, nullable | Broker-validated publishing identity, when present |
| `amqpMessageId` | text, nullable | Transport metadata |
| `eventId` | text, nullable | Only if parsed and syntactically a canonical UUID |
| `batchId` | uuid, nullable | Only if parsed and valid — attributes the rejection to a batch |
| `bodySha256` | bytea (32), not null | Hash of the raw body bytes |
| `bodySize` | int, not null | Raw size in bytes |
| `redactedPayload` | jsonb, nullable | Parseable payloads only, after mandatory **recursive deny-list key masking across the entire parsed payload** (every matching key at any depth is replaced with `"[REDACTED]"`) and R-01 masking of an `UNRESOLVED`/indeterminate actor identifier; null for oversized, malformed or too-deep bodies (raw bytes are never stored) |
| `rejectionKey` | bytea (32), not null, **unique** | Stable idempotency identity: `SHA-256("audit-rejection:v1" || tagged length-prefixed principal || tagged length-prefixed AMQP messageId || rawBodySha256)`. `reason` is not part of the key; a classification change does not create a second row |

Reasons: `PAYLOAD_TOO_LARGE`, `MALFORMED_JSON`, `NESTING_TOO_DEEP`,
`MISSING_PRODUCER_IDENTITY`, `UNKNOWN_PRODUCER`,
`UNSUPPORTED_SCHEMA_VERSION`, `SCHEMA_VIOLATION`,
`BATCH_SEQUENCE_OUT_OF_RANGE`, `PRODUCT_NOT_AUTHORIZED`,
`CONFLICTING_EVENT_ID`, `DUPLICATE_BATCH_SEQUENCE`, `PROCESSING_FAILED`.

Indexes: unique (`rejectionKey`), (`receivedAt`), (`reason`, `receivedAt`),
(`producerId`, `batchId`), (`eventId`). The insert uses
`ON CONFLICT ("rejectionKey") DO NOTHING` and confirms an existing row by key
before a duplicate rejection is acknowledged. The table is append-only and not
exposed by the v1 API; access is an operations function. `bodySha256` and
`rejectionKey` are ingestion/operations evidence only: they are not logged as
payload values, not used as metric labels, not treated as secrets or
authentication tokens, and the M3 query API must not expose them. A redacted
payload is not byte-identical to the original; reprocessing (deferred tool)
must keep transformations idempotent and must reuse the recorded `producerId`,
never re-derive it from a republished message.

### 3.1 Bounded storage, backpressure, and retention

- **No raw request bytes:** parseable payloads are persisted only after
  mandatory recursive deny-list masking; unparseable, oversized, or too-deep
  bodies persist only safe classification/transport metadata, `bodySize`, and
  `bodySha256`, with `redactedPayload = null`.
- **Configurable budgets:** ingress size/depth limits and rejection-storage
  budgets (maximum active rows/bytes and rejection write rate) are
  configuration, with Prometheus alert thresholds set below the hard limits
  ([security.md §4.1](security.md), [messaging.md §9](messaging.md)). Numeric
  values are **[OPEN]** owner/operations decisions (T6/T9), not hardcoded
  business limits. The byte budget is the cumulative sum of the original raw
  rejected-body bytes (`bodySize`), not the physical row footprint; for
  hash-only rejections this is deliberately conservative and may pause earlier
  than the stored byte volume alone would imply. Row and byte counters
  increment only for a newly stored rejection row; duplicates increment
  neither. The operator startup gate refuses to start the consumer while the
  seeded budget remains hard-paused.
- **No ack without durable persistence:** if the rejection row cannot be
  committed (database unavailable, disk/tablespace exhausted, or a hard
  budget reached), the consumer must not acknowledge or discard the RabbitMQ
  message; it pauses consumption and requeues in-flight messages (§5,
  [messaging.md §6](messaging.md)).
- **End-to-end backpressure, never silent drops:** messages stay in
  `audit.events.ingest` while the consumer is paused; if the queue reaches its
  configured `max-length` / `max-length-bytes`, `overflow = reject-publish`
  makes the broker issue negative publisher confirms, and producers must
  treat those and returned unroutable messages as publish failures
  ([messaging.md §8](messaging.md)).
- **Explicit retention:** rejection rows are retained for the 90-day
  `receivedAt`-anchored hot window and removed only through the verified
  archival/retention lifecycle (or an operations-approved
  rejection-specific window) by `audit_archiver` — never by the application
  role ([retention.md §2](retention.md)).

## 4. Batch result derivation (no stored summary)

For `(producerId, batchId)`: let *items* be the stored events and *rej* the
attributed rejections.

1. If both are empty → `404`.
2. *declaredTotal* = the single distinct `batchTotal` of *items*, else null.
3. Integrity issues (each with a count):
   `INCONSISTENT_DECLARED_TOTAL` (>1 distinct totals);
   `INCONSISTENT_SOURCE` (>1 distinct claimed product/environment);
   `OBSERVED_EXCEEDS_DECLARED` (defensive);
   `DUPLICATE_SEQUENCE` (rejections `DUPLICATE_BATCH_SEQUENCE`, plus stored
   duplicates defensively); `SEQUENCE_OUT_OF_RANGE` (rejections
   `BATCH_SEQUENCE_OUT_OF_RANGE`, plus stored out-of-range defensively);
   `REJECTED_ITEMS` (any other attributed rejection).
4. Any issue → `INTEGRITY_ERROR`, `overallOutcome = null`.
5. Else if observed = declared → `COMPLETE`; outcome `SUCCESS` (no
   failures), `FAILURE` (no successes) or `PARTIAL`.
6. Else (observed < declared) → `IN_PROGRESS` if the newest item's
   `receivedAt` is within `BATCH_STALE_AFTER_SECONDS` (proposed 3,600), else
   `INCOMPLETE`; `overallOutcome = null`.

**Unattributable rejections:** a rejection whose `batchId` could not be
recovered (for example an unparseable body with no readable batch ID) cannot
be attributed to any batch. It therefore **cannot prove `INTEGRITY_ERROR`**
for a batch: the affected batch may remain `IN_PROGRESS` and later
`INCOMPLETE`, because the missing item is indistinguishable from one that was
never delivered. Only rejections carrying a valid parsed `batchId` participate
in step 3.

The result shape is `BatchResult` in
[openapi.v1.yaml](schemas/openapi.v1.yaml); a reference model of this
algorithm is tested against that schema in the Phase 1.5 validation suite.
Cost: one indexed aggregate over `(producerId, batchId)` per request — no
row locks, no counters to drift. Computed over hot storage only; retention
keeps a batch's items together (see [retention.md §2](retention.md)).

## 5. Insert flow (per message, after validation and redaction)

1. `INSERT … ON CONFLICT (eventId) DO NOTHING RETURNING id`, with
   `receivedAt` from the database clock.
2. Row inserted → commit → acknowledge.
3. No row (eventId exists) → read the existing row's `producerId` and
   `contentHash`: equal → **idempotent duplicate** (acknowledge, count
   metric); different → **conflict** (rejection `CONFLICTING_EVENT_ID`,
   security alert, acknowledge).
4. Unique violation on `(producerId, batchId, batchSequence)` → rejection
   `DUPLICATE_BATCH_SEQUENCE`, acknowledge.
5. Acknowledge only after the transaction that wrote the event **or** the
   rejection has committed. If the rejection write cannot commit durably, do
   not acknowledge: pause consumption and `basic.nack(requeue=true)` so the
   message stays buffered in the broker ([messaging.md §5.2, §6](messaging.md)).

The exact interplay of `ON CONFLICT` arbitration with the second unique
index is verified by integration tests in Phase 4.

**Concurrency note — [OPEN] (R-06).** `ON CONFLICT (eventId)` arbitrates
only on the `eventId` index. When two copies of the same batch item are
processed concurrently, for example after a producer retry with several
consumers or a prefetch above 1, the partial unique index on
`(producerId, batchId, batchSequence)` may raise a unique violation before
the `eventId` conflict is resolved. If step 4 is applied blindly, an
idempotent duplicate would be recorded as `DUPLICATE_BATCH_SEQUENCE` and the
batch would show a false `INTEGRITY_ERROR`. Recommendation: on a batch-index
violation, re-check whether the `eventId` now exists, classify the delivery
by step 3 if it does, and include this case in the Phase 4 test.

## 6. Database roles

| Role | Privileges | Used by |
|---|---|---|
| `audit_migrator` | Owns schema; DDL | Prisma migrations only (`DATABASE_MIGRATION_URL`) |
| `audit_app` | `INSERT`, `SELECT` on `audit_events`, `ingestion_rejections`; sequence usage; **no** `UPDATE`/`DELETE`/DDL | Running service (`DATABASE_URL`) |
| `audit_archiver` | `SELECT`, `DELETE` on both tables | Future archival job only; **deferred** — M2 creates no archiver role or grants |

## 7. Open questions

- Values for `BATCH_STALE_AFTER_SECONDS` and `INGEST_VISIBILITY_LAG_SECONDS`.
- Numeric ingress and rejection-storage budgets and alert thresholds.
- Whether additional `event` fields need typed columns (e.g. `traceId`).
- Legal retention/hold requirements may extend the explicit 90-day rejection
  hot window (§3.1).
- **R-05 (owner-approved for M2/v1, 2026-12-06):** `contentHash` is computed
  over the canonical event *after* normalization, validation, redaction and
  removal of an unresolved `identifier`. Differences exclusively in removed or
  masked values are therefore treated as equivalent; the first successfully
  persisted event remains authoritative. The residual is explicit:
  - a change to the redaction deny-list between an original delivery and its
    redelivery produces different hashes for identical messages, and so a
    false `CONFLICTING_EVENT_ID`;
  - the service does not claim that every difference in the original producer
    payload is detectable.

  This approval does not approve HMAC storage, close T5, or guarantee
  post-commit durability. Stored data is unaffected; only conflict
  classification/alerts are.
- **R-09:** the gap-free `receivedAt.asc` traversal requires PostgreSQL
  `transaction_timeout` to be lower than `INGEST_VISIBILITY_LAG_SECONDS`
  ([api.md §4](api.md#4-get-v1events)). The timeout has no configuration
  name or proposed value yet. A startup check asserting lag > timeout is
  recommended.
- **R-04:** whether rejections attributed to a batch are archived together
  with the batch's items ([retention.md §8](retention.md#8-open-questions)).

All items are tracked in the [decision register](decision-register.md).
