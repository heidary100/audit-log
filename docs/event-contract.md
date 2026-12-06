# Event Taxonomy and Contract

> **Document status:** Proposed — explains the event contract and is
> authoritative for the versioning policy and the batch rules. Last revised
> 2026-12-06 (documentation review: status header and cross-references; no
> contract change).

The canonical, machine-readable contract is
[`schemas/event.v1.schema.json`](schemas/event.v1.schema.json) (JSON Schema
draft 2020-12). This document explains it. When the two disagree, the schema
wins until a decision changes both.

## 1. Design goals

- **Language-independent and transport-agnostic:** plain JSON + JSON Schema;
  nothing depends on NestJS, Prisma or RabbitMQ.
- **Strict:** unknown properties are rejected at every level (§7.2).
- **Versioned:** every event declares `schemaVersion`; unsupported versions
  fail closed (§7).
- **Producer claims are claims:** `source` and `actor` are recorded as stated
  by the producer. The trusted producer identity is established by the broker
  and recorded by the service outside the event (§9, [security.md](security.md)).
- **Safe by default:** producers sanitize; the service masks sensitive keys in
  free-form objects as a final gate ([security.md §4](security.md)).

## 2. Fields

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schemaVersion` | string, one of the supported minors (`"1.0"`) | yes | Contract version the producer built against |
| `eventId` | lowercase canonical UUID | yes | Globally unique; idempotency key |
| `occurredAt` | RFC 3339 date-time with `T` and explicit offset | yes | Operation time per producer clock; chronology only |
| `source` | object | yes | Claimed `product` (kebab-case) + `environment` |
| `category` | `ENTITY` \| `AUTHENTICATION` | yes | Event class |
| `action` | `CREATE`/`UPDATE`/`DELETE` \| `LOGIN`/`LOGOUT` | yes | Constrained by category |
| `outcome` | `SUCCESS` \| `FAILURE` | yes | Binary, per single operation |
| `actor` | object | yes | `type` + conditional `id` (§4) |
| `entity` | object or null | ENTITY: yes (non-null) · AUTH: null/absent | Target object; `id` may be null |
| `change` | object or null | AUTH: null/absent | `before` / `after` / `attempted` snapshots |
| `error` | object or null | SUCCESS: null/absent | Sanitized `code` + `message` |
| `context` | object | no | `requestId`, `correlationId`, `traceId`, `ipAddress`, `userAgent` |
| `batch` | object or null | no | `batchId` (UUID), `sequence`, `total` — all three required when present |
| `metadata` | object | no | Free-form extension data; redacted like snapshots |

Server-owned data — `receivedAt`, the trusted `producerId`, the redaction
record — is **not** part of this contract. It is carried in the stored-event
envelope ([api.md §3](api.md)) and stored in typed columns
([data-model.md](data-model.md)).

## 3. Category and action matrix (schema-enforced)

| Category | Actions | `entity` | `change` |
|---|---|---|---|
| `ENTITY` | `CREATE`, `UPDATE`, `DELETE` | required object; `entity.id` may be null (e.g. failed CREATE) | optional |
| `AUTHENTICATION` | `LOGIN`, `LOGOUT` | must be null or absent | must be null or absent |

Producer guidance (not schema-enforced): CREATE has `before: null`; DELETE
has `after: null`; failures put the intended change in `attempted`.

## 4. Actor rules (schema-enforced)

| `actor.type` | `actor.id` | Use |
|---|---|---|
| `USER` | required non-empty string | Human whose identity was established |
| `SERVICE` | required non-empty string | Service account / job |
| `UNRESOLVED` | null or absent | Identity not established (e.g. failed login). `identifier` may carry the attempted identity |

- A **successful** `AUTHENTICATION` event must have a `USER` or `SERVICE`
  actor: a successful login establishes identity.
- A **failed** login keeps the actor `UNRESOLVED` unless the producer genuinely
  established the identity (e.g. correct username, wrong second factor).
  Producers must never invent an authenticated actor.
- For `UNRESOLVED` actors the service does not store `identifier` in
  plaintext, because users regularly type passwords into username fields
  ([security.md §5](security.md)).
- Actor fields are recorded claims, never authorization inputs.

## 5. Field-level rules

1. **Event ID:** canonical lowercase UUID only. `format: uuid` alone would
   accept `3F6E…` and `urn:uuid:3f6e…` as different strings for the same
   UUID and defeat string-equality deduplication; the schema pattern forbids
   them. Producers must reuse the same `eventId` when retrying.
2. **Outcome is binary per event.** `PARTIAL` exists only as a derived batch
   result.
3. **Errors:** `outcome = SUCCESS` forbids `error`. On FAILURE, `error` is
   recommended; `code` is UPPER_SNAKE_CASE; `message` ≤ 1,000 characters.
   Longer values are **rejected, never truncated**. The service does not scan
   message text for secrets; producers own message sanitization.
4. **Timestamps:** RFC 3339 with a mandatory `T` separator and explicit
   offset (`Z` recommended). The service normalizes to UTC and stores
   microsecond precision (sub-microsecond digits are dropped — PostgreSQL
   resolution). `occurredAt` is never used for retention; the service records
   `receivedAt` itself.
5. **Snapshots and metadata** are free-form objects. They are the only places
   where key-based redaction masks values.
6. **Size limits:** maximum message body 64 KiB and maximum JSON nesting
   depth (proposed 32) — enforced before parsing completes; oversized or
   too-deep messages are rejected, never truncated.

## 6. Batch semantics

1. A bulk operation emits **exactly one event per item**, successful **or
   failed**. Every item carries the same `batch.batchId` (UUID) and
   `batch.total`, and a distinct `batch.sequence` in `0 … total-1`.
2. `total` counts every item event the producer will emit, including failed
   items. If a bulk operation aborts midway, the producer emits a `FAILURE`
   event (e.g. `error.code = "BATCH_ABORTED"`) for each remaining item so the
   batch can reconcile. A producer that cannot emit an item leaves the batch
   visibly `INCOMPLETE` — the correct signal.
3. Batches are namespaced by the **trusted producer identity**
   (`producerId`), never by the body's `source.product`. Two producers using
   the same `batchId` are two different batches.
4. The service enforces uniqueness of `(producerId, batchId, sequence)` and
   rejects `sequence ≥ total` (semantic rule). Violations are recorded as
   ingestion rejections and surface as batch integrity issues.
5. The batch result (status, counts, overall outcome) is **derived at query
   time** from stored events and attributed rejections; it is not stored and
   not part of this contract ([data-model.md §4](data-model.md)):

| Condition | `status` | `overallOutcome` |
|---|---|---|
| any integrity issue (inconsistent `total` or `source`, duplicate or out-of-range sequence, rejected item, more items than declared) | `INTEGRITY_ERROR` | `null` |
| fewer items than declared, newest received within the staleness window | `IN_PROGRESS` | `null` |
| fewer items than declared, nothing received within the staleness window | `INCOMPLETE` | `null` |
| exactly `total` distinct sequences observed, no issue | `COMPLETE` | `SUCCESS` / `PARTIAL` / `FAILURE` from item outcomes |

A batch with 2 of 150 items is never reported as `SUCCESS`.

A rejection that cannot be attributed to a batch — for example an unparseable
body with no recoverable `batchId` — cannot prove `INTEGRITY_ERROR` for that
batch. The missing item is indistinguishable from one never delivered, so the
batch may remain `IN_PROGRESS` and later `INCOMPLETE`. Only rejections with a
valid parsed `batchId` are attributed ([data-model.md §4](data-model.md)).

## 7. Versioning and evolution policy

### 7.1 Representation

- **One schema file per major version** (`event.v1.schema.json`). A major
  version also has its own routing key (`audit.event.v1`).
- `$defs/schemaVersion.enum` lists **every supported minor** of that major.
  Today: `["1.0"]`.
- When minor `1.N` adds fields, the same change:
  1. adds `"1.N"` to the enum;
  2. adds the new fields as **optional** properties;
  3. adds one conditional per older minor forbidding the new fields, e.g.

     ```json
     { "if":   { "properties": { "schemaVersion": { "const": "1.0" } }, "required": ["schemaVersion"] },
       "then": { "properties": { "newField": false } } }
     ```

  so each event is validated exactly against the minor it declares: a `1.0`
  event carrying a `1.1` field is rejected as a version lie.
- This mechanism is tested by a simulation in the Phase 1.5 validation suite
  (docs/reviews/phase-1.5-resolution.md §6).

### 7.2 Why unknown fields are rejected

`additionalProperties: false` is kept deliberately: unreviewed fields would
bypass redaction review, typos would be stored silently, and contract drift
would be invisible. The cost is that new fields require a minor version and
the rollout below. The service **never** claims to preserve fields it
rejects.

### 7.3 What is a minor vs. a major change

| Change | Version |
|---|---|
| New optional field or optional nested property | minor |
| New enum value (e.g. an environment) | minor — API readers must tolerate unknown enum values |
| New required field, removed field, narrowed type/pattern/length, changed meaning | major (new file + new routing key) |
| Making an optional field required | major |

### 7.4 Rollout (consumer first)

1. The service deploys support for `1.N` (schema change above).
2. Only then may producers emit `1.N`. Producers that do not need the new
   fields keep emitting older minors indefinitely — all minors of a supported
   major stay supported.
3. A message declaring an unsupported version (producer upgraded too early,
   or service rolled back) **fails closed**: it is recorded as an ingestion
   rejection (`UNSUPPORTED_SCHEMA_VERSION`, redacted payload retained), never
   stored as a valid event, and can be reprocessed after the service supports
   the version (reprocessing tool deferred).
4. A new major runs in parallel on its own routing key. The deprecation
   window for an old major is an open question (T12).

Because narrowing a constraint is a major change (§7.3), any limit that is
expected to be added, such as a maximum for `batch.total` (O6), should be
decided before v1 is published to producers (R-13 in the
[decision register](decision-register.md)).

## 8. Validation layers

| Layer | Enforced by | Examples |
|---|---|---|
| Structural | JSON Schema (Ajv 2020-12, strict, `format` asserted) | types, enums, patterns, lengths, conditionals in §3–§5 |
| Semantic (stateless) | service code | `batch.sequence < batch.total` |
| Authorization | service + producer registry | `source.product` and `source.environment` allowed for the trusted `producerId` |
| Stateful | PostgreSQL constraints | `eventId` uniqueness; content-conflict detection; `(producerId, batchId, sequence)` uniqueness |
| Transport | service before parsing | 64 KiB body limit; nesting depth limit |

Producers should validate against the schema before publishing (best
effort); the service always validates.

## 9. Login/logout source — unresolved

The contract supports `LOGIN`/`LOGOUT`, but where the events come from is
**[OPEN]** (T2). The candidates are:

- a Keycloak event listener forwarding to RabbitMQ;
- products reporting their own authentication activity;
- polling the Keycloak Events API.

A Keycloak-side source would itself be a producer, with its own broker
account and registry entry ([ADR-0012](adr/0012-trusted-producer-identity.md)).
The demo **simulates** authentication events and must not describe them as
real Keycloak capture.

## 10. Examples

The schema's `examples` keyword holds valid events: successful login;
failed login with an unresolved actor and an IPv6 address; logout with a
non-UTC offset (normalized on storage); a successful and a failed item of the
same 3-item batch; a failed update with an attempted change; a successful
delete by a service account.
