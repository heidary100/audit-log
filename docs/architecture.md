# Architecture: Containers, Modules and Data Flows

> **Document status:** Proposed — authoritative for the container view,
> internal module responsibilities and data flows. Last revised 2026-12-06
> (documentation review: diagram converted to Mermaid, collector shown; no
> design change). The **M1 foundation is implemented and was accepted by the
> repository owner on 2026-12-06** (workspace, API scaffold, health/metrics,
> isolated Compose infrastructure, contract CI, console shell); ingestion,
> persistence models, the query API and authentication are **not
> implemented**. For the system-context view, trust
> boundaries and failure paths, see the
> [technical-team review](technical-team-review.md#5-high-level-architecture).

## 1. Architecture style

A **NestJS modular monolith** ([ADR-0001](adr/0001-nestjs-modular-monolith.md)):
one deployable that owns the ingestion, persistence, query and
observability modules. Modules access each other only through exported
services. There is no microservice split.

## 2. Container and module view

All elements are **proposed**. Dashed elements are future, undecided, or
operated outside the service.

```mermaid
flowchart TB
  PROD["Internal products (producers)"] -- "AMQP publish: confirms, mandatory, user_id" --> MQ
  subgraph MQ["RabbitMQ"]
    EX["audit.events (topic)"] -- "audit.event.v1" --> IQ["audit.events.ingest (quorum)"]
    IQ -. "delivery limit exceeded" .-> DQ["audit.events.dlx to audit.events.dlq (restricted)"]
  end
  subgraph APP["Admin Audit Logging Service (one NestJS process)"]
    subgraph INGEST["Ingestion module"]
      CON["AMQP consumer and circuit breaker"] --> PIPE["identity, limits, validate, authorize, redact, hash"]
      REG["Producer registry (static configuration)"] --> PIPE
    end
    subgraph PERSIST["Persistence module (Prisma)"]
      WR["Append-only writer"]
      RD["Query reader and batch derivation"]
    end
    subgraph QUERY["Query module"]
      AUTH["Keycloak JWT guard and role check"] --> CTRL["/v1 controllers"]
    end
    subgraph OBS["Observability module"]
      HM["/health/live, /health/ready, /metrics"]
    end
    PIPE --> WR
    CTRL --> RD
  end
  IQ -- "deliver, ack after commit" --> CON
  WR -- "INSERT" --> DB[("PostgreSQL: audit_events, ingestion_rejections; 90-day hot window by receivedAt")]
  RD -- "SELECT" --> DB
  CLIENT["Query consumers"] -- "HTTPS, bearer token" --> AUTH
  AUTH -. "JWKS" .-> KC["Keycloak"]
  COL["Prometheus-compatible collector (operations; assumed)"] -. "scrape" .-> HM
  COL -. "scrape broker exporter" .-> MQ
  GRAF["Grafana"] -. "queries" .-> COL
  DB -. "verified archival (future)" .-> ARC["Archive (target undecided)"]
```

Grafana does not scrape endpoints. It queries a Prometheus-compatible data
source, and that operations provides one is an **[ASSUMPTION]**
([decision register](decision-register.md), Q-15 in the review).

## 3. Components

| Component | Responsibility | Authoritative detail |
|---|---|---|
| **Producers** | Emit versioned JSON events, one per operation or batch item (success and failure); publish with confirms, `mandatory` and `user_id`; reuse `eventId` on retry; outbox recommended | [messaging.md §8](messaging.md#8-producer-responsibilities) |
| **RabbitMQ** | Durable buffering in a quorum queue; at-least-once delivery; validates `user_id` against the connection user; delivery-limit safety net to a restricted DLQ | [messaging.md §3](messaging.md#3-proposed-topology) |
| **Ingestion consumer** | Classifies every delivery as accepted, duplicate, rejected, dependency outage or transient failure; acknowledges only after the event or rejection row commits; pauses on outages | [messaging.md §5–6](messaging.md#5-ingestion-outcomes) |
| **Producer registry** | Configuration mapping broker identities to a `producerId` and the allowed `source.product` / `environment` | [security.md §2](security.md#2-trusted-producer-identity) |
| **Persistence** | Prisma; append-only inserts into `audit_events` and `ingestion_rejections`; uniqueness enforced by PostgreSQL | [data-model.md](data-model.md) |
| **Query API** | Read-only REST; Keycloak; stored-event envelope; derived batch results; two orderings | [api.md](api.md) |
| **PostgreSQL** | System of record for the hot window | [data-model.md](data-model.md) |
| **Metrics** | Prometheus exposition for a collector feeding Grafana; broker metrics come from RabbitMQ's own exporter | [messaging.md §9](messaging.md#9-metrics-grafana-integration) |
| **Archive** | Future; verified before hot deletion; not a backup | [retention.md](retention.md) |

## 4. Ingestion data flow

1. A producer builds an event conforming to `event.v1.schema.json` and
   publishes it: persistent, with confirms, `mandatory` and `user_id`, using
   routing key `audit.event.v1`.
2. RabbitMQ validates `user_id` against the authenticated connection user
   and routes the message to `audit.events.ingest`.
3. The consumer:
   1. resolves the trusted `producerId` from `user_id` via the registry, and
      rejects the message if `user_id` is absent or unknown;
   2. enforces the body size limit, then parses with a depth limit;
   3. checks that `schemaVersion` is supported (failing closed), validates
      against the schema, and applies semantic rules (`sequence < total`);
   4. checks that `source.product` and `environment` are allowed for the
      `producerId`;
   5. normalizes timestamps to UTC, masks sensitive keys, replaces
      unresolved identifiers with their HMAC, and computes `contentHash`;
   6. inserts with `ON CONFLICT (eventId) DO NOTHING`. Identical
      redeliveries are duplicates; different content is a conflict;
      duplicate batch positions are rejections;
   7. acknowledges **after** the commit of the event or rejection row.
4. Classified rejections are stored (redacted, or hash-only) and
   acknowledged. They are not retried, and raw bodies are not dead-lettered.
5. On a database outage, the consumer pauses consumption and returns
   in-flight messages without consuming their delivery budget. The messages
   stay buffered in RabbitMQ.

Guarantee: **at-least-once delivery; each `eventId` is stored at most once.**
Exactly-once is not claimed. The guarantee's boundaries are stated in
[messaging.md §2](messaging.md#2-delivery-guarantee--exact-wording).

## 5. Query data flow

1. The consumer obtains a Keycloak access token and calls the API over TLS.
2. The API validates the token and the audit-read role.
3. Filters and the cursor become an indexed SQL query. Results are returned
   as stored-event envelopes, and batch results are aggregated on request.
4. Queries never modify data.

## 6. Unresolved integrations

| Item | Status |
|---|---|
| Login/logout event source | **[OPEN]** T2. The demo simulates these events |
| Producer identity mechanism and broker accounts | **[OPEN]** T1 (operations); **[BLOCKER]** |
| Archive target and retrieval | **[OPEN]** T3 |
| REST ingestion endpoint | **[OPEN]** T4 |
| Metrics collector for Grafana | **[ASSUMPTION]** (operations) |

## 7. Explicitly excluded (initial version)

Redis and Kafka (ADR-0011); partitioning; real Keycloak event capture;
update and delete interfaces; stored batch summaries.
