# Admin Audit Logging Service

Centralized administrative audit logging for internal products: one service
that ingests, stores, and serves audit events produced by administrative
operations across the organization's systems.

> **Status:** documentation baseline, Phase 1.5 revision. No application code
> exists yet. See the [Phase 1.5 resolution report](docs/reviews/phase-1.5-resolution.md)
> and [MVP scope](docs/mvp-scope.md).

## What this service does

- Ingests **administrative audit events only** through RabbitMQ:
  at-least-once delivery; each `eventId` is stored at most once.
- Records the **broker-authenticated producer identity** for every event,
  separately from the product the message claims.
- Records **successful and failed** operations, including entity
  `CREATE` / `UPDATE` / `DELETE` and authentication `LOGIN` / `LOGOUT`.
- Supports **bulk operations with partial success**: one event per item
  (successful or failed) sharing a batch ID and declared total; the batch
  result is derived from the stored events and is never `SUCCESS` while
  incomplete.
- Serves stored events to internal products through a **REST query API**
  authenticated with **Keycloak**.
- Keeps records **append-only**; 90 days of hot retention measured from
  server receipt time, followed by verified archival.
- Exposes health and metrics endpoints for **Grafana** integration.

## Proposed architecture baseline

| Concern | Choice |
|---|---|
| Application architecture | NestJS modular monolith |
| System of record | PostgreSQL |
| Data access | Prisma ORM |
| Event ingestion | RabbitMQ (at-least-once + idempotent persistence) |
| Query interface | REST API |
| User authentication / authorization | Keycloak |
| Monitoring | Grafana via metrics endpoint |
| Explicitly excluded initially | Redis, Kafka |

These are **working proposals**; every ADR in [`docs/adr/`](docs/adr/)
remains *Proposed* pending developer approval.

## Documentation index

| Document | Purpose |
|---|---|
| [Requirements](docs/requirements.md) | Assumptions, functional and non-functional requirements, glossary |
| [Event contract](docs/event-contract.md) | Event taxonomy, rules, examples |
| [Event JSON Schema](docs/schemas/event.v1.schema.json) | Machine-readable, versioned, language-independent contract |
| [Architecture](docs/architecture.md) | System context, components, ingestion and query data flows |
| [Security](docs/security.md) | Security architecture, trust boundaries, redaction policy |
| [Data model](docs/data-model.md) | Proposed tables, columns, indexes, constraints |
| [REST API](docs/api.md) | Query API design and conventions |
| [OpenAPI](docs/schemas/openapi.v1.yaml) | Machine-readable API contract |
| [RabbitMQ](docs/messaging.md) | Broker topology and delivery semantics |
| [Retention & archival](docs/retention.md) | Hot retention window and verified archival policy |
| [MVP scope](docs/mvp-scope.md) | Demo scope, acceptance criteria, deferred features |
| [Local development](docs/development.md) | Repository conventions and local environment plan |
| [ADRs](docs/adr/) | Architecture decision records |

## Repository layout

```text
.
├── .env.example          # Planned configuration names; safe placeholders only
├── .gitignore
├── README.md
└── docs/
    ├── README.md         # Documentation index and maintenance rules
    ├── requirements.md
    ├── event-contract.md
    ├── architecture.md
    ├── security.md
    ├── data-model.md
    ├── api.md
    ├── messaging.md
    ├── retention.md
    ├── mvp-scope.md
    ├── development.md
    ├── adr/              # Architecture decision records (0001–0012)
    ├── reviews/          # Review records (Phase 1.5 resolution)
    └── schemas/          # Canonical machine-readable contracts
        ├── event.v1.schema.json
        └── openapi.v1.yaml
```

## Conventions

- **Proposed vs. confirmed:** documents distinguish working proposals,
  inferred requirements, and confirmed decisions. Nothing is silently
  treated as an approved company requirement.
- **No invented environments:** no company-specific URLs, realm names, or
  credentials appear anywhere; `example.invalid` (RFC 2606) is used for all
  placeholders.
- **No secrets:** `.env` is git-ignored; `.env.example` contains variable
  names and safe placeholders only.
- **Changes require approval:** nothing is committed or pushed without
  explicit developer approval.

## Known open questions

Organizational decisions pending: product-level read scoping, auditing of
reads, legal retention and holds, environments and deployment topology,
mandatory Transactional Outbox, maximum batch size and peak throughput,
Keycloak role mapping, license.

Technical/operations items include: producer identity mechanism at the
broker, login/logout event source, archive target, REST ingestion, and
service naming ("centeralize" vs. "centralize").

Full list: [MVP scope — open questions](docs/mvp-scope.md#5-open-questions).

## License

Not yet decided. All rights reserved until the developer selects a license.
