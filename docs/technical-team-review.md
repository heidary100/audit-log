# Admin Audit Logging Service — Technical Team Architecture Review

> **Document status:** Proposed — architecture and documentation baseline.
> The **M1 foundation and M2 ingestion/persistence are implemented and
> accepted for development/synthetic scope** (M1 accepted 2026-12-06; M2
> accepted 2026-12-07). The query API, authentication and full console are
> **not implemented**. All 12 ADRs remain **Proposed**; neither acceptance is
> production-readiness approval or ADR approval. Prepared 2026-12-06;
> implementation state updated 2026-12-07 (M3 specification decisions
> C-11–C-15; query/auth still not implemented).

This is the entry point for the technical team. It explains the problem,
the proposed architecture and the open decisions in one sitting. It
summarizes and links; it does not replace the detailed specifications. Where
this document and a detailed document disagree, the detailed document is
authoritative (see [How to use this document](#how-to-use-this-document)).

## Contents

1. [Executive summary](#1-executive-summary)
2. [Problem statement and objectives](#2-problem-statement-and-objectives)
3. [Scope and non-goals](#3-scope-and-non-goals)
4. [Requirements, assumptions and traceability](#4-requirements-assumptions-and-traceability)
5. [High-level architecture](#5-high-level-architecture)
6. [Component responsibilities](#6-component-responsibilities)
7. [Event ingestion lifecycle](#7-event-ingestion-lifecycle)
8. [Event schema and data model](#8-event-schema-and-data-model)
9. [Reliability and failure handling](#9-reliability-and-failure-handling)
10. [Bulk operations and batch semantics](#10-bulk-operations-and-batch-semantics)
11. [Security and privacy architecture](#11-security-and-privacy-architecture)
12. [Query API and access-control model](#12-query-api-and-access-control-model)
13. [Retention, archival and recovery](#13-retention-archival-and-recovery)
14. [Observability and operations](#14-observability-and-operations)
15. [Proposed technology stack](#15-proposed-technology-stack)
16. [MVP scope and implementation roadmap](#16-mvp-scope-and-implementation-roadmap)
17. [Architectural decisions (ADR summary)](#17-architectural-decisions-adr-summary)
18. [Unresolved decisions and risks](#18-unresolved-decisions-and-risks)
19. [Questions for the technical team](#19-questions-for-the-technical-team)

## How to use this document

**Status vocabulary.** These labels are used consistently across the
documentation set ([full definitions](README.md#status-vocabulary)):

| Label | Meaning |
|---|---|
| **Confirmed requirement** | Established by the project brief or the organization |
| **Proposed** | Recommended technical approach awaiting approval |
| **Approved** | Explicitly approved by the owner or organization (nothing is Approved yet) |
| **Open question** | Needs more information or a decision |
| **Assumption** | Temporary premise used to make progress |
| **Production blocker** | Must be resolved before production use |

> **Caveat on "Confirmed requirement".** The original project brief is not in
> the repository. Requirements tagged as confirmed were recorded from the
> brief in Phase 1 and have not been re-verified against it since. The owner
> is asked to confirm them ([Q-01](#19-questions-for-the-technical-team)).

**Reading path.**

| If you are… | Read this document, then |
|---|---|
| Technical lead / architect | [Decision register](decision-register.md), the [ADRs](adr/) |
| Backend engineer | [Event contract](event-contract.md), [messaging](messaging.md), [data model](data-model.md), [API](api.md) |
| Infrastructure / operations | [Messaging](messaging.md), [retention](retention.md), [development](development.md), the operations items in the [decision register](decision-register.md) |
| Security / privacy reviewer | [Security](security.md), [retention §5–6](retention.md#5-backup-versus-archive), [event contract §4](event-contract.md#4-actor-rules-schema-enforced) |

**Sources of truth.** The machine-readable contracts —
[`schemas/event.v1.schema.json`](schemas/event.v1.schema.json) and
[`schemas/openapi.v1.yaml`](schemas/openapi.v1.yaml) — take precedence over
prose. After them, each topic has one authoritative document, listed in the
[documentation index](README.md#documents).

---

## 1. Executive summary

- **What:** a standalone service that receives **administrative** audit
  events from many internal products, stores them durably and append-only,
  serves them to other applications through a read-only REST API, and later
  archives them after a 90-day hot period.
- **How events arrive:** products publish versioned JSON events to
  **RabbitMQ**. The service consumes them, validates them, removes sensitive
  values, and writes them to **PostgreSQL**. It acknowledges each message
  only after the database commit.
- **Delivery guarantee:** *at-least-once delivery; each `eventId` is stored
  at most once.* Exactly-once is not claimed. Events lost before they reach
  the broker (a producer crash between its business commit and the publish)
  are outside the guarantee. A Transactional Outbox closes that gap; whether
  it is mandatory is an open question.
- **Trust:** the producer is identified by its **broker-authenticated
  account**, not by the product name written in the message. API callers are
  authenticated with **Keycloak**. These are two separate trust boundaries.
- **Failure behaviour:** invalid messages are recorded in a masked
  rejection store and acknowledged. Duplicates are absorbed by a unique
  constraint, and conflicting reuse of an `eventId` raises an alert. When the
  database is unavailable, consumption pauses and messages wait in the
  broker; they are never dead-lettered or dropped.
- **Bulk operations:** one event per item, successful or failed. The batch
  result (`IN_PROGRESS` / `INCOMPLETE` / `COMPLETE` / `INTEGRITY_ERROR`) is
  derived at query time. A batch with missing items is never reported as
  `SUCCESS`.
- **Maturity:** this is a **proposed documentation baseline** with two
  validated machine-readable contracts. No code exists. Several questions
  that block production are still open: producer-identity mechanism,
  product-level read scoping, legal retention, outbox mandate, capacity
  inputs, backup and disaster-recovery policy.
- **What the team is asked to do:** challenge the design, answer the
  questions in [§19](#19-questions-for-the-technical-team), and recommend
  approve, change or reject for each ADR.

## 2. Problem statement and objectives

### 2.1 Problem

Multiple internal products perform administrative operations: creating
users, changing roles, deleting records, signing administrators in and out.
These operations need an audit trail that is complete, trustworthy,
consistently structured across technology stacks, protected against
modification, and queryable by other applications.

The business case for centralizing this, as opposed to per-product audit
logs, comes from the project brief. The brief is not in the repository.

### 2.2 Why a separate service (architectural rationale)

The following reasons are **derived from the documented design**. They are
not quoted from the brief:

| Reason | Where it shows up in the design |
|---|---|
| **Independent trust domain.** Producers can write events but cannot modify or delete them afterwards. The service's own database role cannot either. | Own database ([requirements A10](requirements.md#1-baseline-premises)), append-only roles ([ADR-0006](adr/0006-append-only-records.md)) |
| **One contract for all stacks.** Products in different languages emit the same versioned JSON. | [ADR-0007](adr/0007-versioned-json-event-contract.md) |
| **Uniform protection.** Redaction, size limits and fail-closed validation are enforced in one place as a final gate. | [security.md §4](security.md#4-redaction-policy) |
| **Lifecycle not controlled by producers.** Retention is anchored on server receipt time. | [ADR-0009](adr/0009-retention-archival.md) |
| **Producers decoupled from audit availability.** The broker buffers events while the service or its database is down. | [ADR-0003](adr/0003-rabbitmq-async-ingestion-at-least-once.md) |

### 2.3 Objectives

1. Record every administrative operation, successful or failed, including
   administrator login and logout.
2. Never lose an event the broker has accepted, never store an event twice,
   and never silently accept a conflicting reuse of an event ID.
3. Never persist secrets; minimize and protect personal data.
4. Report bulk operations accurately, including partial success and
   incompleteness.
5. Let authorized applications query and incrementally follow audit data.
6. Keep 90 days in hot storage, then archive verifiably, subject to legal
   requirements that are still open.

## 3. Scope and non-goals

| In scope (proposed baseline) | Out of scope or deferred |
|---|---|
| Administrative audit events only ([A1](requirements.md#1-baseline-premises)) | Customer-facing or non-administrative activity |
| Asynchronous ingestion through RabbitMQ | REST ingestion endpoint — **Open question** (T4) |
| `ENTITY` events (`CREATE`/`UPDATE`/`DELETE`) and `AUTHENTICATION` events (`LOGIN`/`LOGOUT`), success and failure | Real Keycloak login/logout capture — the MVP **simulates** these events (T2) |
| Bulk operations with partial success | Stored batch summaries (results are derived) |
| Read-only REST query API with Keycloak | Update/delete interfaces of any kind |
| 90-day hot retention anchored on `receivedAt` | Archival pipeline, partitioning and deletion jobs (designed, not in the MVP) |
| Prometheus metrics and health endpoints | Grafana dashboards and alert provisioning (deferred) |
| Redaction as a final gate | Value scanning of free text for secrets (not claimed) |
| | Redis, Kafka ([ADR-0011](adr/0011-no-redis-kafka-initial-version.md)); exactly-once delivery; tamper evidence or hash chaining (deferred); search over archived data (Open question, T3) |

Full MVP scope and acceptance criteria: [mvp-scope.md](mvp-scope.md).

## 4. Requirements, assumptions and traceability

Identifiers (A*n*, FR-*nn*, NFR-*nn*, O*n*, T*n*) are the existing ones from
[requirements.md](requirements.md) and the
[decision register](decision-register.md). **Review importance** shows where
team attention is most valuable. It is not a priority set by the owner.

| Requirement / concern | Current treatment | Source | Status | Review importance |
|---|---|---|---|---|
| Administrative events only | Producers filter; the service records what it receives and cannot tell administrative from other activity | A1 | Confirmed requirement | Medium |
| Load: ~1,000–2,000 **requests**/hour (average) | A request rate, not an event rate: one bulk request emits one event per item. Peak rate and maximum batch size unknown | A2, NFR-01 | Confirmed requirement (reported initial figure); peak and batch size **Open question** (O6) | **High** — capacity and queue bounds cannot be sized |
| Asynchronous ingestion | RabbitMQ quorum queue, publisher confirms, `mandatory`, manual ack after commit | FR-01, [ADR-0003](adr/0003-rabbitmq-async-ingestion-at-least-once.md) | Confirmed requirement; design Proposed | High |
| Success and failure outcomes | Binary `outcome` per event; `PARTIAL` exists only for batches | FR-02 | Confirmed requirement | Low |
| Entity CRUD and login/logout | Category/action matrix enforced by the schema | FR-03, FR-04 | Confirmed requirement | Low |
| Login/logout capture source | Contract supports it; capture mechanism undecided; MVP simulates | A8 | Confirmed requirement; mechanism **Open question** (T2) | **High** |
| Unresolved actor, missing entity | `actor.type = UNRESOLVED` with null id; `entity.id` nullable | FR-05 | Confirmed requirement (interpretation from Phase 1.5) | Medium — confirm the interpretation |
| Bulk operations with partial success | One event per item; batch result derived at query time | FR-09, FR-10, [ADR-0008](adr/0008-bulk-events-batch-summary.md) | Confirmed requirement; derivation Proposed (owner-directed) | **High** — FR-10 was reworded from "summary record" (Q-02) |
| Idempotency under at-least-once delivery | Unique `eventId`; content-hash conflict detection | A4, FR-18, NFR-03 | Confirmed requirement; design Proposed | High |
| Trusted producer identity | Broker-validated `user_id` → producer registry → `producerId` | A13, FR-19, [ADR-0012](adr/0012-trusted-producer-identity.md) | Proposed; mechanism **Open question** (T1); **Production blocker** | **High** |
| No secrets persisted | Key-based masking of free-form objects; rejection store masked or hash-only | FR-17, FR-20 | Confirmed requirement; policy Proposed | **High** — residual risks in §11.4 |
| Personal data (IP, user agent, identifiers) | Kept for the hot window and the archive, deleted under the same policy; compliance requirements unspecified | A11 | **Assumption**; compliance **Open question** (O3) | **High** |
| Query API with Keycloak | Read-only REST `/v1`; JWT validation; single audit-read role | FR-13, FR-14, A7, ADR-0004, ADR-0005 | Confirmed requirement; design Proposed | **High** — product-level scoping open (O1) |
| Filtering | Time, category, action, outcome, producer, source, actor, entity, batch, request and correlation IDs | FR-16 | Proposed | Low |
| Incremental traversal | `order=receivedAt.asc` with a visibility horizon | FR-21, [api.md §4](api.md#4-get-v1events) | Proposed | Medium |
| Append-only records | `audit_app` has `INSERT`/`SELECT` only; separate migrator and archiver roles | A5, NFR-06, [ADR-0006](adr/0006-append-only-records.md) | Confirmed requirement; design Proposed | Medium |
| 90-day hot retention, then archival | Anchored on `receivedAt`; verified archival before deletion; not in the MVP | A6, NFR-10, [ADR-0009](adr/0009-retention-archival.md) | Confirmed requirement (90 days); anchor Proposed (owner-directed); archive target **Open question** (T3) | High |
| Legal retention and holds | Not defined | O3 | **Open question**; **Production blocker** for any deletion | **High** |
| Backup and disaster recovery | Backups are separate from archives; policy, RPO and RTO undefined | NFR-10, [retention.md §5](retention.md#5-backup-versus-archive) | **Open question** (T7) | **High** — see §13.3 |
| Durability across restarts | Persistent messages, quorum queue, committed transactions | NFR-02 | Confirmed requirement | Medium |
| Payload limits | 64 KiB body, depth 32, `error.message` ≤ 1,000 chars; reject, never truncate | NFR-07 | Proposed | Low |
| Latency and availability targets | p95 < 500 ms proposed; availability not quantified | NFR-04, NFR-05, A12 | Proposed; **Open question** (T11) | Medium |
| Observability | Prometheus metrics, health endpoints; dashboards deferred | FR-15, NFR-09, [ADR-0010](adr/0010-grafana-monitoring.md) | Confirmed requirement; design Proposed | Medium |
| Isolated infrastructure | Own database and broker; no shared containers | A10, NFR-12 | Confirmed requirement | Low |
| No Redis or Kafka initially | — | A9, [ADR-0011](adr/0011-no-redis-kafka-initial-version.md) | Confirmed requirement (constraint); ADR Proposed | Low |
| TLS for REST and broker | Required; production TLS termination deferred | NFR-08 | Confirmed requirement | Medium |
| Versioned contract, fail closed | One schema file per major; per-minor conditionals | FR-12, [ADR-0007](adr/0007-versioned-json-event-contract.md) | Confirmed requirement; policy Proposed | Medium |

Measurability: NFR-01 depends on O6, NFR-04 is a proposed target, and NFR-05
has no measurable target. The quantitative non-functional requirements are
therefore **not yet testable**. This is recorded as T11.

## 5. High-level architecture

**Style:** one NestJS application organized as a **modular monolith**
([ADR-0001](adr/0001-nestjs-modular-monolith.md)). It owns ingestion,
persistence, the query API and observability. Every element below is
**proposed**. Dashed lines are future, undecided, or operated outside this
service.

```mermaid
flowchart LR
  subgraph producers["Internal product applications (producers)"]
    P1["Product A"]
    P2["Product B"]
  end
  subgraph broker["RabbitMQ (proposed 4.4.1)"]
    EX["Exchange audit.events (topic)"]
    Q["Quorum queue audit.events.ingest"]
    DLQ["audit.events.dlq (safety net, restricted)"]
  end
  subgraph svc["Admin Audit Logging Service (NestJS modular monolith)"]
    ING["Ingestion consumer"]
    API["REST query API /v1 (read-only)"]
    OPS["Health and metrics endpoints"]
  end
  PG[("PostgreSQL (proposed 18.7): audit_events, ingestion_rejections")]
  KC["Keycloak (OIDC)"]
  CONS["Query consumers: internal products and authorized users"]
  MON["Prometheus-compatible collector and Grafana (operations; assumed)"]
  ARC["Archive (target undecided; future)"]

  P1 -- "AMQP publish: confirms, mandatory, user_id" --> EX
  P2 -- "AMQP publish" --> EX
  EX -- "routing key audit.event.v1" --> Q
  Q -. "delivery limit exceeded" .-> DLQ
  Q -- "deliver, manual ack" --> ING
  ING -- "INSERT as audit_app" --> PG
  API -- "SELECT as audit_app" --> PG
  CONS -- "HTTPS with bearer token" --> API
  CONS -. "obtain token" .-> KC
  API -. "validate token via JWKS" .-> KC
  MON -. "scrape /metrics" .-> OPS
  MON -. "scrape broker metrics" .-> broker
  PG -. "verified archival as audit_archiver (future)" .-> ARC
```

Notes:

- Grafana does not scrape endpoints itself. It reads from a
  Prometheus-compatible data source. That such a collector exists and is
  operated by operations is an **Assumption** ([Q-15](#19-questions-for-the-technical-team)).
- RabbitMQ is used only for ingestion, never for queries.
- Internal module layout and data flows:
  [architecture.md](architecture.md).

## 6. Component responsibilities

| Component | Responsible for | Explicitly not responsible for | Authoritative detail |
|---|---|---|---|
| **Producer** (each product) | Building schema-valid events; one event per operation or batch item; reusing the `eventId` on retry; publisher confirms **and** return handling; sanitizing payloads; (recommended) Transactional Outbox | Choosing its own trusted identity (the broker establishes it) | [messaging.md §8](messaging.md#8-producer-responsibilities) |
| **RabbitMQ** | Durable buffering in a quorum queue; validating `user_id` against the connection user; returning unroutable messages; applying `reject-publish` backpressure; dead-lettering after the delivery limit | Validating content; redaction; querying | [messaging.md §3](messaging.md#3-proposed-topology) |
| **Ingestion consumer** | Classifying each delivery into one of six outcome classes; acknowledging only after commit; pausing on dependency outages; bounded reject for unexpected internal failures | Retrying permanent rejections; using the broker DLQ for classified rejections | [messaging.md §5–6](messaging.md#5-ingestion-outcomes) |
| **Producer registry** (static configuration) | Mapping broker identity → `producerId` and allowed `source.product` / `source.environment` | Authenticating producers (the broker does that) | [security.md §2](security.md#2-trusted-producer-identity) |
| **Validation and redaction** | Size and depth limits; schema and semantic checks; masking sensitive keys; no plaintext unresolved identifiers; identifier search deferred (T5); content hash | Scanning values or free text for secrets | [event-contract.md §8](event-contract.md#8-validation-layers), [security.md §4–5](security.md#4-redaction-policy) |
| **Persistence** (Prisma + raw SQL migrations) | Append-only inserts into `audit_events` and `ingestion_rejections`; uniqueness enforced by PostgreSQL | Updates or deletes; caching | [data-model.md](data-model.md) |
| **Query API** | Read-only `/v1` endpoints; JWT validation and role check; two orderings; deriving batch results on request | Any mutation; serving archived data | [api.md](api.md), [OpenAPI](schemas/openapi.v1.yaml) |
| **Health and metrics** | Liveness, readiness (PostgreSQL only) and Prometheus exposition | Broker queue metrics (RabbitMQ exports its own) | [api.md §2](api.md#2-endpoints), [messaging.md §9](messaging.md#9-metrics-grafana-integration) |
| **PostgreSQL** | System of record for the hot window; assigning `receivedAt` from the database clock; enforcing role privileges | Being the archive or the backup | [data-model.md §6](data-model.md#6-database-roles) |
| **Keycloak** | Issuing and signing tokens for API callers | Authenticating RabbitMQ producers | [ADR-0005](adr/0005-keycloak-authentication.md) |
| **Archival job** (future) | Export → verify → delete, as `audit_archiver` | Backups | [retention.md §4](retention.md#4-archival-job-future-proposed-design) |

## 7. Event ingestion lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant P as Producer
  participant X as RabbitMQ exchange audit.events
  participant Q as Quorum queue audit.events.ingest
  participant C as Ingestion consumer
  participant DB as PostgreSQL
  P->>X: publish (persistent, mandatory, user_id, routing key audit.event.v1)
  alt user_id does not match the connection user
    X-->>P: publish refused by the broker
  else message is unroutable
    X-->>P: basic.return (a publish failure, even if a confirm follows)
  else message is routed
    X->>Q: enqueue
    Q-->>P: basic.ack confirm, or basic.nack if the queue is full (reject-publish)
  end
  Q->>C: deliver (manual acknowledgement mode)
  C->>C: resolve producerId from user_id via the producer registry
  C->>C: body size limit, parse with depth limit, schemaVersion, JSON Schema, semantic rules
  C->>C: authorize source.product and source.environment for producerId
  C->>C: normalize to UTC, mask sensitive keys, remove unresolved identifier (no HMAC; T5 open), compute contentHash
  alt event accepted
    C->>DB: INSERT audit_events ON CONFLICT (eventId) DO NOTHING, then COMMIT
  else permanent rejection
    C->>DB: INSERT ingestion_rejections (masked payload, or metadata and hash only), then COMMIT
  end
  DB-->>C: commit confirmed
  C->>Q: basic.ack (only after the commit)
```

1. **Publishing is a producer responsibility.** The producer must handle
   confirms *and* returns. Every negative confirm, return or confirm timeout
   is a publish failure, retried with the **same** `eventId`.
2. **Identity comes first.** A message without `user_id`, or from an account
   that is not registered, is rejected before its body is parsed.
3. **Validation fails closed.** An unsupported `schemaVersion` becomes a
   rejection; it is never stored as a valid event.
4. **The stored event is canonical, not the original bytes.** It is UTC
   normalized, redacted, and wrapped in a server envelope that carries
   `receivedAt`, `producerId` and `redactedPaths`.
5. **Acknowledgement follows the commit** of the event row or the rejection
   row, and nothing else.

Authoritative classification order: [messaging.md §5.1](messaging.md#51-classification-order).
Insert flow: [data-model.md §5](data-model.md#5-insert-flow-per-message-after-validation-and-redaction).

## 8. Event schema and data model

### 8.1 Event contract (v1)

| Group | Fields | Key rules |
|---|---|---|
| Identity and version | `schemaVersion` (`"1.0"`), `eventId` | Lowercase canonical UUID only (one spelling per UUID, so deduplication works) |
| Time | `occurredAt` | RFC 3339 with `T` and an offset; normalized to UTC, µs precision. Used for chronology only, never for retention |
| Claimed origin | `source.product`, `source.environment` | A **claim**, checked against the trusted `producerId` |
| Classification | `category`, `action`, `outcome` | `ENTITY` → `CREATE`/`UPDATE`/`DELETE`; `AUTHENTICATION` → `LOGIN`/`LOGOUT`; outcome `SUCCESS`/`FAILURE` |
| Actor | `actor.type`, `id`, `identifier`, `displayName` | `USER`/`SERVICE` need an `id`; `UNRESOLVED` has none; a successful login cannot be `UNRESOLVED` |
| Target and change | `entity`, `change.before` / `after` / `attempted` | Required for `ENTITY`, forbidden for `AUTHENTICATION`; snapshots are free-form and redacted |
| Failure | `error.code`, `error.message` | Forbidden on `SUCCESS`; message ≤ 1,000 chars, rejected (never truncated) if longer |
| Context | `requestId`, `correlationId`, `traceId`, `ipAddress`, `userAgent` | IP address and user agent are personal data |
| Batch | `batchId`, `sequence`, `total` | All three required when present; `sequence < total` |
| Extension | `metadata` | Free-form; redacted like snapshots |

Unknown properties are rejected at every level. New fields require a new
minor version, deployed to the service before any producer emits it
([event-contract.md §7](event-contract.md#7-versioning-and-evolution-policy)).

### 8.2 Storage

| Table | One row per | Notable columns and constraints |
|---|---|---|
| `audit_events` | Accepted event | Unique `eventId`; `producerId`; `receivedAt` (database clock); `contentHash` (SHA-256 of RFC 8785 JSON); canonical `event` as `jsonb` plus typed projections; `redactedPaths`; unique `(producerId, batchId, batchSequence)` |
| `ingestion_rejections` | Rejected message | `reason` (12 values); `bodySha256`, `bodySize`; `redactedPayload` only for parseable bodies; `batchId` only if parsed and valid |

There are no mutable tables, and batch results are never stored. Details:
[data-model.md](data-model.md).

## 9. Reliability and failure handling

### 9.1 Guarantee

> **At-least-once delivery; each `eventId` is stored at most once.**

The guarantee has two boundaries. **Before the broker**, an event lost
between a producer's business commit and its publish is not covered; the
Transactional Outbox addresses this (O5). **After the commit**, an
acknowledged event is only as durable as the PostgreSQL database and its
recovery policy (§13.3, T7).

### 9.2 Failure paths

```mermaid
flowchart TD
  D["Delivery received"] --> ID{"Trusted user_id present and registered?"}
  ID -- "no" --> REJ
  ID -- "yes" --> V{"Size, parse, version, schema, semantic and authorization checks pass?"}
  V -- "no" --> REJ["Permanent rejection: write ingestion_rejections row with masked payload or hash only"]
  V -- "yes" --> INS["INSERT audit_events ON CONFLICT (eventId) DO NOTHING"]
  INS -- "row inserted" --> OK["Commit, then ack: accepted"]
  INS -- "eventId already stored" --> H{"Same producerId and contentHash?"}
  H -- "yes" --> DUP["Ack as idempotent duplicate and count it"]
  H -- "no" --> CONF["CONFLICTING_EVENT_ID and security alert"]
  CONF --> REJ
  INS -- "batch position already used" --> DBS["DUPLICATE_BATCH_SEQUENCE"]
  DBS --> REJ
  INS -- "transient error while database is healthy" --> RT{"Bounded retries succeed? (proposed 3 attempts)"}
  RT -- "yes" --> OK
  RT -- "no" --> PF["PROCESSING_FAILED"]
  PF --> REJ
  INS -- "database unavailable" --> PAUSE
  REJ --> RW{"Rejection row committed?"}
  RW -- "yes" --> ACKR["Ack: never retried, never dead-lettered"]
  RW -- "no: database down, disk full or budget reached" --> PAUSE["Pause: cancel consumer, nack with requeue, probe with backoff"]
  PAUSE --> BUF["Messages remain in audit.events.ingest"]
  BUF --> FULL{"Queue at max-length or max-length-bytes?"}
  FULL -- "yes" --> BP["reject-publish: producers get basic.nack and retry with the same eventId"]
  FULL -- "no" --> WAIT["Resume when the database recovers"]
  CRASH["Consumer crash or connection loss before ack"] --> DC{"Delivery limit exceeded? (default 20)"}
  DC -- "no" --> D
  DC -- "yes" --> DLQ["Dead-letter to audit.events.dlq: may hold the raw body, alert, restricted access"]
```

| Scenario | Behaviour | Where specified |
|---|---|---|
| Invalid event (malformed, oversized, schema violation, unsupported version, unauthorized product) | One masked or hash-only rejection row, then ack. Never retried, never sent to the broker DLQ | [messaging.md §5.2](messaging.md#52-why-rejections-are-not-dead-lettered-by-the-broker-and-backpressure-rules) |
| Duplicate, identical content | Ack; `duplicate` metric; nothing stored | [data-model.md §5](data-model.md#5-insert-flow-per-message-after-validation-and-redaction) |
| Duplicate ID, different content | `CONFLICTING_EVENT_ID` rejection and alert; the original row is unchanged | same |
| Transient message-level error (deadlock, serialization failure) | Retries in process (~0.2 s, 1 s, 5 s), then `PROCESSING_FAILED` | [messaging.md §5](messaging.md#5-ingestion-outcomes) |
| Database outage, any length | Circuit breaker: `basic.cancel`, then `basic.nack(requeue=true)`, then a probe with backoff (cap ~30 s). The delivery budget is not consumed | [messaging.md §6](messaging.md#6-dependency-outages--pause-do-not-dead-letter) |
| Extended outage fills the queue | `reject-publish` sends negative confirms to producers, which must hold and retry (or rely on their outbox) | [messaging.md §3.1](messaging.md#31-at-least-once-dead-lettering-requirements-and-queue-capacity) |
| Rejection store cannot write (outage, disk, hard budget) | Treated as an outage: no ack, pause, backpressure | [security.md §4.1](security.md#41-rejection-store-resource-protection-and-backpressure) |
| Crash loop on one message | The delivery limit (default 20) dead-letters it to the restricted DLQ with an alert; the drain tool is deferred | [messaging.md §5.3](messaging.md#53-the-broker-dlq-is-a-safety-net) |
| Producer crashes before publishing | Event lost unless the producer uses an outbox (O5) | [messaging.md §8](messaging.md#8-producer-responsibilities) |

**Version-specific broker behaviour.** The pause procedure depends on
RabbitMQ ≥ 4.3. From that version, `basic.nack(requeue=true)` does not count
toward the quorum-queue delivery limit, while connection loss still does.
The corollary is that `nack` with requeue must be used **only** for the pause
path: a message-level error requeued that way would be redelivered
indefinitely. This was checked against the RabbitMQ 4.4 documentation on
2026-12-06 (see [messaging.md §6](messaging.md#6-dependency-outages--pause-do-not-dead-letter)).
It must still be proven by a Phase 4 integration test.

## 10. Bulk operations and batch semantics

- Every item, successful **or failed**, emits exactly one event with the
  same `batchId` (UUID) and `total`, and a distinct `sequence`
  (0 … `total`−1). An aborted bulk operation emits `FAILURE` events (for
  example `BATCH_ABORTED`) for the remaining items.
- Batches are namespaced by the **trusted `producerId`**. The database
  enforces a unique `(producerId, batchId, sequence)`.
- The result is **derived on request** from the stored items and any
  rejections attributed to the batch. There is no stored summary, no
  counter and no `UPDATE` privilege.

```mermaid
flowchart TD
  S["GET /v1/producers/producerId/batches/batchId"] --> E{"Stored items or attributed rejections in hot storage?"}
  E -- "no" --> NF["404"]
  E -- "yes" --> I{"Any integrity issue?"}
  I -- "yes" --> IE["INTEGRITY_ERROR, overallOutcome null"]
  I -- "no" --> C{"Distinct sequences observed equal declared total?"}
  C -- "yes" --> CO["COMPLETE: overallOutcome SUCCESS, PARTIAL or FAILURE"]
  C -- "no" --> ST{"Newest item received within BATCH_STALE_AFTER_SECONDS?"}
  ST -- "yes" --> IP["IN_PROGRESS, overallOutcome null"]
  ST -- "no" --> IC["INCOMPLETE, overallOutcome null"]
```

Integrity issues: inconsistent `total` or source, observed items exceeding
the declared total, duplicate or out-of-range sequence, or any other
attributed rejection. A batch with 2 of 150 items is never `SUCCESS`.

**Known limitations:**

- A rejection without a parseable `batchId` cannot be attributed to its
  batch. That batch shows `IN_PROGRESS` and later `INCOMPLETE`, not
  `INTEGRITY_ERROR`.
- Producers must know `total` up front.
- Rejection rows are append-only, so a rejected item keeps its batch at
  `INTEGRITY_ERROR` even if the item is later reprocessed (the reprocessing
  tool is deferred).

Authoritative algorithm: [data-model.md §4](data-model.md#4-batch-result-derivation-no-stored-summary).

## 11. Security and privacy architecture

### 11.1 Trust boundaries

```mermaid
flowchart LR
  subgraph TB1["Boundary 1: ingestion, broker-authenticated"]
    PR["Producer process"] -- "AMQP, per-producer broker account; mechanism Open (T1)" --> BR["RabbitMQ checks user_id equals the connection user; no account has the impersonator tag"]
    BR -- "validated user_id" --> REG["Producer registry: user_id to producerId and allowed source.product and environment"]
    BODY["Message body: source and actor are claims, never identity"] -. "checked against" .-> REG
  end
  subgraph TB2["Boundary 2: query, Keycloak-authenticated"]
    U["API caller"] -- "bearer token over TLS" --> TV["Token validation: issuer, audience, signature, expiry"]
    TV --> RC["Role check: audit-read role, placeholder audit.read"]
    RC -. "Open question O1: scope results by producerId?" .-> SC["Product-level scoping (undecided)"]
  end
  REG -- "INSERT" --> DB[("PostgreSQL: audit_app has INSERT and SELECT only")]
  RC -- "SELECT" --> DB
```

- **Keycloak does not authenticate producers.** Producer authentication is
  a broker concern. The broker validates `user_id` only *if it is set*, so
  messages without it are rejected, and the guarantee must be proven by a
  forged-`user_id` integration test before production use
  ([ADR-0012](adr/0012-trusted-producer-identity.md)).
- **Body claims are never authorization inputs.** `source.*` and `actor.*`
  are recorded evidence.

### 11.2 Sensitive data

| Control | Proposed treatment |
|---|---|
| Secrets in snapshots and metadata | Recursive, case-insensitive key-based masking with `"[REDACTED]"`; RFC 6901 paths recorded in `redactedPaths`; not switchable |
| Typed passwords in username fields | For `UNRESOLVED` actors, no plaintext is stored; M3 removes the identifier without HMAC (T5 deferred). Identifier search is not part of v1; a future T5-approved change must define HMAC storage, key management/rotation and the contract. |
| Rejected messages | Parseable payloads are masked across the whole structure; unparseable bodies keep metadata and SHA-256 only |
| Oversized input | Rejected, never truncated |
| Logs | No message bodies, snapshot values or rejected payloads |
| Secrets in the repository | None; `.env` is git-ignored; placeholders use `example.invalid` |

### 11.3 Database privileges

| Role | Privileges | Used by |
|---|---|---|
| `audit_migrator` | Owns the schema; DDL | Migrations only |
| `audit_app` | `INSERT`, `SELECT` on both tables | Running service |
| `audit_archiver` | `SELECT`, `DELETE` on both tables | Future archival job only; **deferred** — M2 creates no archiver role or grants |

### 11.4 Security limitations (not hidden)

1. **No value scanning.** A secret under an innocuous key, or inside
   `error.message`, is not detected. Producers own sanitization.
2. **The broker DLQ may hold raw, unredacted bodies.** Access is
   restricted and every arrival alerts. DLQ TTL and access policy are open
   (T6).
3. **Rejected payloads can contain an unresolved actor's attempted
   identifier in plaintext.** M2 removes accepted unresolved identifiers
   without HMAC (T5 unsigned) and masks rejected `UNRESOLVED`/indeterminate
   actor identifiers. Rejected payloads labelled `USER`/`SERVICE` are treated
   as established and are not masked; that is the documented R-01 residual.
   This is an open gap (finding R-01;
   [security.md §5](security.md#5-attempted-identities-of-unresolved-actors)).
4. **Global read access is development-only.** M3 global `audit.read` access
   is limited to `NODE_ENV=development`, `AUDIT_SYNTHETIC_DATA_ONLY=true`,
   loopback hosts and synthetic data. Production startup fails closed until
   O1 product-level authorization is approved; no production authorization
   guarantee is claimed.
5. **Reads are not audited** (O2). M3 generates no read-audit events;
   operational logs are method/route/status/duration and metrics are bounded
   resource/status/outcome labels. Neither is an accountability audit trail.
6. **`/metrics` is unauthenticated.** It relies on network restriction by
   operations.
7. **Deleted personal data persists in backups** until they expire (T7).
8. **Tamper evidence is deferred.** Integrity rests on database privileges.
9. **Production TLS, secret-manager integration and the identifier HMAC
   key-rotation policy are not yet designed** (deferred; T5).

Authoritative: [security.md](security.md).

## 12. Query API and access-control model

| Endpoint | Purpose |
|---|---|
| `GET /v1/events` | Filtered query; `order=occurredAt.desc` (default, for search) or `receivedAt.asc` (incremental traversal); `limit` 1–200 (default 50); versioned HMAC-SHA256-signed opaque cursor with TTL, key identifier and active/previous-key rotation; bound to its ordering and filters. `actorIdentifier` is not a v1 parameter (T5 deferred). |
| `GET /v1/events/{eventId}` | One stored-event envelope |
| `GET /v1/producers/{producerId}/batches/{batchId}` | Derived batch result |
| `GET /health/live`, `GET /health/ready`, `GET /metrics` | Operational; unauthenticated. Readiness checks PostgreSQL only, deliberately not the broker |

**Incremental traversal without gaps.** Concurrent ingestion transactions
can commit out of `receivedAt` order. For that reason, `receivedAt.asc`
returns only rows older than `now − INGEST_VISIBILITY_LAG_SECONDS`, and that
lag must exceed the maximum ingestion transaction duration. The maximum is
enforced by PostgreSQL's `transaction_timeout`, which is why PostgreSQL 17 or
newer is required. Two consequences: the newest events appear in this
ordering only after the lag, and a proposed name/value exists
(`INGEST_TRANSACTION_TIMEOUT_MS` / 25 s), but R-09 remains open.

**Access-control model (proposed):** a valid Keycloak token plus one
audit-read role. M3 permits global read access only in local development with
`AUDIT_SYNTHETIC_DATA_ONLY=true` and loopback database, issuer, explicit JWKS
(if configured) and broker hosts; production startup fails closed until O1
product-level authorization is approved. The
synthetic attestation is an operator assertion, not a data inspection. Errors
use RFC 9457 problem details; `401` and `403` are distinct. Realm, client, role
names and the claim the role is read from are open (O7). Auditing of reads
(O2) is open. Identifier search is deferred (T5) and `actorIdentifier` is
absent from v1. If scoping is adopted, it must be based on `producerId`, never
on `source.product`.

Authoritative: [api.md](api.md) and [openapi.v1.yaml](schemas/openapi.v1.yaml).

## 13. Retention, archival and recovery

### 13.1 Lifecycle

```mermaid
flowchart LR
  R["Receipt: receivedAt from the database clock"] --> S["Durable, append-only storage in audit_events"]
  S --> Q["Queryable through the v1 API while in hot storage"]
  Q --> E{"Older than 90 days by receivedAt, and the newest item of its batch also eligible?"}
  E -- "no" --> Q
  E -- "yes" --> X["Export to archive with manifest (future; target Open, T3)"]
  X --> V{"Read-back verification: counts and checksums match?"}
  V -- "no" --> QU["Quarantine the window, alert, delete nothing"]
  V -- "yes" --> LH{"Legal hold applies? (only if introduced, O3)"}
  LH -- "yes" --> Q
  LH -- "no" --> DEL["Delete verified rows from hot storage as audit_archiver"]
  subgraph BK["Separate process: backup and disaster recovery (policy Open, T7)"]
    B1["Backups of hot storage"] --> B2["Restore of the live database"]
  end
  S -. "copied by" .-> B1
```

### 13.2 Policy

- **Anchor:** `receivedAt`, assigned by the database. `occurredAt` is
  producer-controlled and could otherwise delay or accelerate deletion.
- **No query-time cut-off.** Events remain queryable until the archival job
  has verified and removed them.
- **Batch together:** a batch's items are archived when its newest item is
  eligible. *Gap:* rejections attributed to a batch are not covered by this
  rule, so a batch result could change when they are archived first
  (finding R-04).
- **Verified archival** happens before any deletion. Archived data is not
  served by the v1 API.
- **Not in the MVP:** archival, deletion and partitioning.

### 13.3 Backup and disaster recovery

Backups and archives have different purposes, retention and deletion
triggers. Neither substitutes for the other
([retention.md §5](retention.md#5-backup-versus-archive)). Beyond that, the
documentation set defines **no backup policy, RPO or RTO** (T7). A recovery
consequence follows directly from the design: once an event is committed
and acknowledged, the broker no longer holds it. A restore to an earlier
point in time therefore **permanently loses acknowledged events** from the
gap, and at-least-once delivery cannot recover them. The recovery objectives
and the backup mechanism (for example continuous WAL archiving) are open
operations decisions (finding R-03).

## 14. Observability and operations

- **Health:** liveness checks the process only. Readiness checks PostgreSQL
  only, so a broker outage does not take the read API out of service.
- **Service metrics** (`/metrics`, Prometheus text format): ingestion
  results; rejections by reason; consumer pause state and outage counters;
  rejection-store volume against its budget; processing time; receipt lag
  (`receivedAt − occurredAt`, which shows producer clock skew); redactions;
  gauges for incomplete and integrity-error batches; query latency and
  status codes. Labels are bounded.
- **Broker metrics** (from RabbitMQ's own Prometheus endpoint): queue depth
  and bytes, unacknowledged count, publish/return/nack rates, DLQ depth.
- **Alerts** (to be provisioned by operations; dashboards and alerts are
  deferred): conflicts, identity or authorization rejections, sustained
  pause, any DLQ arrival, rejection-store budget ratio, rejection spikes.
- **Operational rules already specified:**
  - Never toggle RabbitMQ feature flags blindly.
  - Production quorum queues use an odd multi-node group size (normally 3).
    The development value `1` must never become a production default.
  - Plan an upgrade review before RabbitMQ 4.4 community support ends.
  - Drain the DLQ only through the normal classification path (the tool is
    deferred).
- **Not yet defined:** deployment topology and environments (O4), scaling
  model, runbooks, alert thresholds (T9) and capacity (O6).

Authoritative: [messaging.md §9](messaging.md#9-metrics-grafana-integration),
[ADR-0010](adr/0010-grafana-monitoring.md),
[development.md §2.1](development.md#21-quorum-queue-configuration-for-development-vs-production).

## 15. Proposed technology stack

All entries are **Proposed** and pending owner approval (T10). Versions were
set in Phase 1.6.2 and were **not re-verified** in this review. The
broker and PostgreSQL behaviours the design depends on were re-checked
against vendor documentation on 2026-12-06.

| Component | Proposed baseline | Why it matters to the design |
|---|---|---|
| Node.js | 24 (Maintenance LTS) | Supported by Prisma 7 |
| pnpm | 12.17.0 (exact pin) | Reproducible installs |
| TypeScript | 6.0.3, `strict` | Required peer of `@nestjs/schematics` v12 |
| NestJS | 12.x | Modular monolith (ADR-0001) |
| Module format and tests | ESM (NodeNext) and Vitest | Defaults of `nest new` (ESM) and Prisma 7 |
| Prisma ORM | 7.x, plus raw SQL migrations | Partial unique indexes, checks and grants need raw SQL |
| PostgreSQL | 18.7 (17+ required) | `transaction_timeout` for the visibility horizon |
| RabbitMQ | 4.4.1 (4.3+ required) | `nack` requeue not counted toward the delivery limit |
| Keycloak | Version **Open question** (Phase 5) | REST API authentication |
| Contract tooling | Ajv 2020-12 strict, Redocly with committed config | Contract CI ([development.md §4](development.md#4-testing-strategy-outline-for-later-phases)) |

Authoritative: [development.md §3](development.md#3-toolchain-proposed-baseline-pending-owner-approval).

## 16. MVP scope and implementation roadmap

**MVP goal:** producer → RabbitMQ → ingestion (identify → limit → validate →
authorize → redact → dedupe/persist) → PostgreSQL → Keycloak-authenticated
REST query → metrics, on isolated Docker Compose infrastructure, verified by
16 acceptance criteria ([mvp-scope.md](mvp-scope.md)).

| Phase | Content | Gate |
|---|---|---|
| 1 – 1.6.2 | Requirements, architecture, contracts, reviews and corrections (done) | — |
| 2 | Scaffolding: NestJS app, toolchain pins, Compose, CI skeleton with contract tests | Owner approval of the baseline and T10 |
| 3 | Prisma schema, migration, indexes, roles | — |
| 4 | Ingestion slice | Starts with broker integration tests: forged `user_id`, nack and delivery count, `ON CONFLICT` arbitration |
| 5 | Query slice, Keycloak, pagination | O7 (a development realm is enough before) |
| 6 | Batch semantics, simulated authentication events | — |
| 7 | Hardening, metrics, tests, documentation refresh | — |

Phases 2 and later are proposals; the owner decides scope and order
([development.md §6](development.md#6-phase-map)).

**Tests that prove the design, not just the code:** the forged-`user_id`
refusal; nack not consuming the delivery budget; `ON CONFLICT` behaviour
with the second unique index, including concurrent duplicates (R-06); the
concurrent-transaction pagination test
([development.md §4.1](development.md#41-required-phase-2ingestion-verification-test-incremental-pagination-under-concurrent-transactions));
and the backpressure acceptance criterion AC-16.

**The MVP is not production-ready by design.** Production deployment, TLS
termination, secret management, archival and real login capture are
deferred, and the production blockers in §18 remain.

## 17. Architectural decisions (ADR summary)

All ADRs are **Proposed**. "Owner-directed" means the owner set the
direction during Phase 1.5; it is not an approval.

| ADR | Decision | Main trade-off | Key dependency or open item |
|---|---|---|---|
| [0001](adr/0001-nestjs-modular-monolith.md) | One NestJS modular monolith | Simplicity versus independent scaling of ingestion and query | No comparative evaluation recorded |
| [0002](adr/0002-postgresql-prisma-data-layer.md) | PostgreSQL + Prisma; canonical `jsonb` + projections; two append-only tables | Prisma cannot express partial indexes or grants, so raw SQL migrations are needed | PostgreSQL 17+ |
| [0003](adr/0003-rabbitmq-async-ingestion-at-least-once.md) | RabbitMQ, at-least-once delivery, idempotent persistence, six outcome classes (including bounded unexpected-internal-failure reject), pause on outage | Buffering and safety versus a careful consumer and broker-version coupling | RabbitMQ 4.3+; O5, O6, T6 |
| [0004](adr/0004-rest-query-api.md) | Read-only REST `/v1`, envelope, two orderings | Search API, not a push feed | O1, O2, T4 |
| [0005](adr/0005-keycloak-authentication.md) | Keycloak for API callers only | Organization IdP versus dependency on operations-provided configuration | O7 |
| [0006](adr/0006-append-only-records.md) | `INSERT`/`SELECT`-only application role; no mutable tables | Integrity versus no corrections | Tamper evidence deferred |
| [0007](adr/0007-versioned-json-event-contract.md) | Strict JSON Schema per major; per-minor conditionals; consumer-first rollout; fail closed | Safety versus a version bump for every new field | T8, T12 |
| [0008](adr/0008-bulk-events-batch-summary.md) | One event per item; batch result derived at query time (owner-directed) | Results cannot drift versus producers needing `total` up front | O6, Q-02 |
| [0009](adr/0009-retention-archival.md) | 90 days from `receivedAt` (owner-directed anchor); verified archival; backup ≠ archive | Producer-proof lifecycle versus future pipeline work | O3, T3, T7 |
| [0010](adr/0010-grafana-monitoring.md) | Prometheus metrics for Grafana; dashboards deferred | Standard format versus a stable metrics contract | Assumed collector (Q-15) |
| [0011](adr/0011-no-redis-kafka-initial-version.md) | No Redis or Kafka initially | Fewer moving parts versus a revisit if needs grow | O6 |
| [0012](adr/0012-trusted-producer-identity.md) | `producerId` from a broker-enforced mechanism plus registry | Spoof resistance versus per-producer accounts | T1 (**Production blocker**) |

## 18. Unresolved decisions and risks

The complete register, with impact, affected component and the milestone
each item must be resolved by, is in
**[decision-register.md](decision-register.md)**.

### 18.1 Production blockers (from existing documentation)

| ID | Decision | Why it blocks production |
|---|---|---|
| T1 | Producer-identity mechanism and broker accounts, plus the forged-`user_id` test | Without it, `producerId`, and everything built on it, is not trustworthy |
| O1 | Product-level read scoping | Defines the production authorization model |
| O2 | Auditing of reads | Production access-accountability requirement |
| O3 | Legal retention and holds | No hot deletion or archive expiry can be configured safely |
| O5 | Mandatory Transactional Outbox | Defines the end-to-end loss guarantee |
| T5 | HMAC sign-off and key management; identifier search deferred | Required before storing unresolved identifiers or exposing identifier lookup in production |
| T6 | Queue bounds, DLQ TTL and access, rejection budgets | `max-length` / `max-length-bytes` are required in production |
| T7 | Backup policy (and RPO/RTO, R-03) | Personal data in backups; recovery loses acknowledged events |

### 18.2 New findings from this review

These were raised by the 2026-12-06 documentation review. Full details are
in the [review record](reviews/documentation-review-2026-12-06.md); none
has been decided.

| ID | Severity | Finding |
|---|---|---|
| R-01 | Important | Rejected payloads may keep an unresolved actor's attempted identifier, which may be a typed password, in plaintext |
| R-02 | Important | One faulty or malicious producer can exhaust the shared rejection budget and pause ingestion for **all** producers, pushing backpressure to every product |
| R-03 | Important | No RPO/RTO; a database restore permanently loses acknowledged events |
| R-04 | Minor | Attributed rejections are not archived together with their batch |
| R-05 | Minor | `contentHash` is computed after redaction: differences only in redacted values are not detected, and deny-list changes can cause false conflicts. **Owner-approved for M2/v1 on 2026-12-06** with the first persisted event authoritative; the residual remains explicit. This is not HMAC/T5 approval |
| R-06 | Minor | Concurrent duplicate deliveries of a batch item may be misclassified as `DUPLICATE_BATCH_SEQUENCE` |
| R-09 | Minor | `transaction_timeout` has no final owner/operations configuration name or value, although the pagination guarantee depends on it. M3 proposes `INGEST_TRANSACTION_TIMEOUT_MS` = 25000 ms as a development default and verifies the live value; R-09 remains open |
| R-13 | Minor | Bounding `batch.total` after producers adopt v1 would be a breaking (major) contract change |

### 18.3 Residual risks accepted in the design

These are carried forward from the
[Phase 1.5 report §8.4](reviews/phase-1.5-resolution.md#84-residual-risks-accepted-in-the-design):
undetected secrets under innocuous keys; raw bodies in the safety-net DLQ;
connection losses consuming the delivery budget; producer-side loss without
an outbox; personal data persisting in backups until they expire.

## 19. Questions for the technical team

Each question names the register entry it would resolve or inform.
Organizational questions are listed so the team can recommend; the decision
stays with the organization.

**Requirements and scope**

- **Q-01** Do the requirements tagged *Confirmed requirement* in
  [requirements.md](requirements.md) match the original brief? (The brief
  is not in the repository.)
- **Q-02** Is a query-time batch result acceptable, or does the brief
  require a persisted batch summary record (FR-10, ADR-0008)?
- **Q-03** What are the peak event rate and the maximum batch size (O6)? Should
  the batch size become a schema limit before v1 is published (R-13)?
- **Q-04** Which login/logout source should be used (T2)? If it is a Keycloak
  event listener, Keycloak becomes a producer that needs its own broker
  account.

**Architecture and backend**

- **Q-05** Is a single modular monolith acceptable, given that ingestion and
  query share one process and one database (ADR-0001)?
- **Q-06** Is the six-class outcome model complete? Is pausing the whole
  consumer the right reaction to a full rejection store (R-02)?
- **Q-07** Should `contentHash` cover pre-redaction content or the unresolved
  identifier's HMAC (R-05)? Note that a hash of unredacted content
  introduces its own exposure.
- **Q-08** Is the visibility-horizon approach acceptable for incremental
  consumers? Which configuration should carry `transaction_timeout` (R-09)?

**Infrastructure and operations**

- **Q-09** Which producer-identity mechanism should be used: validated
  `user_id` or topic authorization (T1)? Who creates and owns broker
  accounts?
- **Q-10** What are the queue bounds, DLQ TTL and access policy, and the
  rejection budgets (T6)?
- **Q-11** What are the RPO and RTO, and which backup mechanism (T7, R-03)?
- **Q-12** Which environments exist, and do production and staging share a
  broker (O4)?
- **Q-13** Should the Transactional Outbox be mandatory for all producers
  (O5)? What happens to an admin operation when publishing is
  backpressured?
- **Q-14** Is the toolchain baseline approved (T10)?
- **Q-15** Is a Prometheus-compatible collector available to scrape the
  service and the broker for Grafana?

**Security and privacy**

- **Q-16** Is the HMAC scheme for unresolved identifiers acceptable, and what
  is the key-rotation policy (T5)? Should it extend to the rejection store
  (R-01)?
- **Q-17** Is product-level read scoping required for production, and what
  producer/role mapping should replace the M3 development-only global access?
  Must reads be audited (O2)?
- **Q-18** Is the key-based redaction deny-list sufficient, given that there
  is no value scanning?
- **Q-19** What are the legal retention, legal holds and data-subject
  obligations for audit data and backups (O3)?

**Approval**

- **Q-20** For each ADR: approve, approve with conditions, or reject? Which
  open items must close before Phase 2 begins, as opposed to before
  production?
