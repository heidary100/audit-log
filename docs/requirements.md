# Requirements and Baseline Premises

> **Document status:** Proposed — authoritative for baseline premises,
> functional and non-functional requirements, and the glossary. Last revised
> 2026-12-07 (M3: attempted-identity filter deferred; FR-16 actor filters
> limited to type/id). Summary and traceability:
> [technical-team-review.md §4](technical-team-review.md#4-requirements-assumptions-and-traceability).

**Status tags** ([definitions](README.md#status-vocabulary)):

- **[CONFIRMED]** — Confirmed requirement, from the project brief or the
  organization.
- **[ASSUMPTION]** — Assumption; needs confirmation.
- **[PROPOSED]** — working proposal.
- **[APPROVED]** — approved; nothing is approved yet.
- **[OPEN]** — Open question.

Annotations such as "refined (Phase 1.5)" record how a confirmed
requirement was interpreted.

> **Caveat:** the original brief text is not in the repository. `[CONFIRMED]`
> tags (legacy `[BRIEF]`) were assigned in Phase 1 and are reproduced here,
> not re-verified. The owner is asked to confirm them
> ([Q-01](technical-team-review.md#19-questions-for-the-technical-team)).

## 1. Baseline premises

Scope, load and constraints that frame the design. Most premises are
confirmed requirements; the status column shows which ones are assumptions
or proposals.

| # | Premise | Status | Notes |
|---|---|---|---|
| A1 | The service ingests **administrative audit events only**; non-administrative activity is out of scope. | [CONFIRMED] | Filtering strategy: producers are responsible; the service records what it receives. |
| A2 | Sustained load is approximately **1,000–2,000 requests/hour** on average. | [CONFIRMED] | This is a request rate, not an event rate: one bulk request emits one event per item. Peak rate and maximum batch size are **[OPEN]** organizational inputs. |
| A3 | Producers are **internal products** that publish events to RabbitMQ; internal products also **consume** stored events through the REST API. | [CONFIRMED] | External (third-party) access is not assumed. |
| A4 | **At-least-once** delivery; each `eventId` is stored at most once. Exactly-once is not claimed. | [CONFIRMED] | See ADR-0003 and docs/messaging.md. Loss before the broker (producer crash between business commit and publish) is outside the guarantee; Transactional Outbox recommended, mandate **[OPEN]**. |
| A5 | Audit records are **append-only**; no update/delete operations exist for stored events. | [CONFIRMED] | Retention deletion is an operations function, not an API function. |
| A6 | Hot retention is **three months**, followed by archival. | [CONFIRMED] | Anchor: server `receivedAt` (Phase 1.5, owner-directed; still Proposed). Archive target, legal retention and holds are open (docs/retention.md). |
| A7 | Keycloak authenticates **users of the REST API**. It does **not** automatically authenticate RabbitMQ producers. | [CONFIRMED] | Two separate trust boundaries; see docs/security.md. |
| A8 | Login/logout events are required, but their capture mechanism (Keycloak event listener, producer-side reporting, or Events API polling) is **unresolved**. | [CONFIRMED] / [OPEN] | The demo **simulates** authentication events. |
| A9 | No Redis, Kafka, or additional message brokers in the initial version. | [CONFIRMED] | ADR-0011. |
| A10 | The service runs on its own dedicated database and isolated local infrastructure; it never shares the database of another product. | [CONFIRMED] | Local ports must avoid existing containers. |
| A11 | Event payloads may contain personal data (e.g., IP addresses); compliance requirements beyond redaction are **not yet specified**. | [ASSUMPTION] | Flagged for the owner; compliance requirements are open (O3). |
| A12 | Quantitative latency/availability targets below are **proposals** until the owner confirms them (T11). | [PROPOSED] | See NFR section. |
| A13 | `source.product` in a message is a producer claim. The trusted producer identity is established by the broker and recorded by the service. | [PROPOSED] | docs/security.md §2, ADR-0012. Mechanism **[OPEN]** (operations). |

## 2. Functional requirements

| # | Requirement | Status and provenance |
|---|---|---|
| FR-01 | The service ingests audit events asynchronously via RabbitMQ. | [CONFIRMED] |
| FR-02 | Each event records exactly one outcome: `SUCCESS` or `FAILURE`. | [CONFIRMED] |
| FR-03 | Entity events support `CREATE`, `UPDATE`, and `DELETE` actions. | [CONFIRMED] |
| FR-04 | Authentication events support `LOGIN` and `LOGOUT` actions and have **no entity**. | [CONFIRMED] |
| FR-05 | Events must support an **unresolved actor** (e.g., failed login attempts) and a **missing entity**. | [CONFIRMED] — interpreted (Phase 1.5): unresolved actor = `actor.type UNRESOLVED` with null `id`; missing entity = `entity: null` for authentication events and `entity.id: null` for entity events whose target has no identifier. Entity events always describe the entity type. |
| FR-06 | Every event identifies its **source product** and **environment**. | [CONFIRMED] |
| FR-07 | Entity events may carry **before/after snapshots**, and failures may carry **attempted changes**. | [CONFIRMED] |
| FR-08 | Failure events may carry **sanitized error details** (code + message). Raw stack traces are never stored. | [CONFIRMED] |
| FR-09 | Bulk operations produce **one event per affected entity**, all sharing a **batch ID**. | [CONFIRMED] — refined (Phase 1.5): one event per item **including failed items**; each carries a UUID `batchId`, `sequence` and the declared `total`. |
| FR-10 | An accurate, retrievable **batch result** reports partial success: totals per outcome, overall outcome, and whether the batch is complete. | [CONFIRMED] — reworded (Phase 1.5): Phase 1 wrote "batch summary record"; no evidence that a persisted row is itself required (the brief is not in the repository). Implemented as a query-time derivation; a batch with fewer items than declared is never reported as successful. |
| FR-11 | Events carry **request and correlation context** (request ID, correlation ID, optional trace ID, IP, user agent). | [CONFIRMED] |
| FR-12 | Events are **versioned** (`schemaVersion`) and identified by a globally unique **event ID**. Unsupported versions are rejected (fail closed). | [CONFIRMED] |
| FR-13 | The REST API provides read-only querying of stored events and derived batch results. | [CONFIRMED] |
| FR-14 | The REST API authenticates callers with Keycloak and authorizes by role. | [CONFIRMED] |
| FR-15 | The service exposes health (liveness/readiness) and metrics endpoints for Grafana integration. | [CONFIRMED] |
| FR-16 | Stored records can be filtered by occurred/received time range, category, action, outcome, producer, claimed source, actor (type/id), entity, batch, request ID, and correlation ID. Attempted-identity search is deferred (T5) and is not part of v1. | [PROPOSED] |
| FR-17 | The service never persists secrets, passwords, tokens, or raw stack traces; redaction is enforced at ingestion. | [CONFIRMED] |
| FR-18 | The service stores each event ID at most once. A redelivery with identical content is acknowledged as a duplicate; reuse of an event ID with different content is recorded and alerted as an integrity incident. | [CONFIRMED] — refined (Phase 1.5) |
| FR-19 | The service records the trusted producer identity for every stored event and rejects messages whose claimed product is not authorized for that identity. | [PROPOSED] |
| FR-20 | Rejected messages are recorded without retaining unredacted secrets: masked payload when parseable, hash and metadata otherwise. | [PROPOSED] |
| FR-21 | Consumers can traverse events incrementally in server-receipt order without missing late-arriving events. | [PROPOSED] |

## 3. Non-functional requirements

All quantitative targets are **[PROPOSED]** and need owner confirmation (T11). NFR-01 depends on O6, and NFR-05 has no measurable target yet.

| # | Requirement | Status and provenance |
|---|---|---|
| NFR-01 | Sustained ingestion at the A2 request rate, multiplied by the (open) average batch size, without degradation. | [CONFIRMED] — corrected (Phase 1.5): Phase 1 wrote "events/hour". |
| NFR-02 | Durability: accepted events survive service/broker/database restarts (persistent messages, durable queues, committed transactions). | [CONFIRMED] |
| NFR-03 | At-least-once delivery; each `eventId` stored at most once; duplicates acknowledged, never double-stored. A database outage pauses consumption rather than dead-lettering the backlog. | [CONFIRMED] |
| NFR-04 | Query API latency: p95 < 500 ms for filtered queries over the 90-day hot window under average load. | [PROPOSED] |
| NFR-05 | Availability: the ingestion path degrades gracefully (queues buffer events) if the query API is under load. | [PROPOSED] |
| NFR-06 | Append-only enforcement via database privileges: the application role has no `UPDATE`/`DELETE`/DDL; migrations use a separate role. | [CONFIRMED] |
| NFR-07 | Payload limits: maximum body 64 KiB and maximum nesting depth (proposed 32); oversized values are rejected, never truncated. | [PROPOSED] |
| NFR-08 | Security: TLS for REST and broker connections; Keycloak JWT validation (issuer, audience, signature, expiry). | [CONFIRMED] |
| NFR-09 | Observability: structured logs, ingest/query metrics, health checks, Grafana-compatible metrics exposition. | [CONFIRMED] |
| NFR-10 | Retention: 90-day hot window anchored on `receivedAt`; archival verified before any deletion; archiving is idempotent; backups are separate from archives. | [CONFIRMED] |
| NFR-11 | Testability: unit, integration, and contract tests for the event schema and query API. | [PROPOSED] |
| NFR-12 | Operability: containerized local environment with isolated database and broker; no dependency on other products' infrastructure. | [CONFIRMED] |

## 4. Glossary

| Term | Definition |
|---|---|
| **Actor** | The identity that performed (or attempted) an operation. May be a user, a service account, or **unresolved** (identity unknown, e.g., failed login). |
| **Entity** | The business object an operation targeted (e.g., user, role, product, order). Authentication events have no entity. |
| **Event** | One immutable audit record describing a single operation by one actor on one entity (or one authentication attempt). |
| **Outcome** | The result of the operation: `SUCCESS` or `FAILURE`. Partial success exists only at the **batch** level. |
| **Batch** | A bulk operation. One event per affected entity, all sharing a `batchId`. |
| **Batch result** | Derived at query time from a batch's stored items: status (`IN_PROGRESS`/`INCOMPLETE`/`COMPLETE`/`INTEGRITY_ERROR`), counts, and — only when complete — overall outcome (`SUCCESS`/`PARTIAL`/`FAILURE`). |
| **Producer identity (`producerId`)** | The service's identifier for the publisher, resolved from the broker-authenticated identity; distinct from the claimed `source.product`. |
| **Producer** | An internal product that publishes audit events to RabbitMQ. |
| **Consumer (API)** | An internal product or authorized user that reads events via REST. |
| **Hot retention** | The period (90 days from `receivedAt`) during which events are kept in PostgreSQL and queryable. |
| **Archival** | Moving events out of hot storage into colder, cheaper storage after verification. |
| **At-least-once** | Delivery guarantee: every message is delivered at least once; duplicates are possible and must be tolerated. Combined with the unique `eventId`, each event is stored at most once. |
| **Idempotent persistence** | Storing the same event twice has no additional effect; enforced by the unique event ID. |
| **Append-only** | Records can be inserted and read but never updated or deleted through application interfaces. |
| **Redaction** | Masking values under sensitive keys with `"[REDACTED]"` before persistence, recording their JSON Pointer paths. |
| **Schema version** | The `schemaVersion` field plus the canonical JSON Schema that defines how to interpret an event payload. |
