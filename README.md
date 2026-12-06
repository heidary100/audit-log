# Admin Audit Logging Service

Centralized administrative audit logging for internal products: one service
that ingests, stores and serves audit events produced by administrative
operations across the organization's systems.

> **Status:** proposed architecture and documentation baseline (Phases
> 1–1.6.2, plus the 2026-12-06 documentation review), **awaiting
> technical-team review**. No application code, package manifest or
> infrastructure exists yet. All ADRs are *Proposed*; nothing is approved.
>
> **Start here:** [Technical team architecture review](docs/technical-team-review.md).

## What the service is designed to do

- Ingest **administrative audit events only** through RabbitMQ, with
  at-least-once delivery. Each `eventId` is stored at most once.
- Record the **broker-authenticated producer identity** for every event,
  separately from the product the message claims.
- Record **successful and failed** operations, including entity
  `CREATE` / `UPDATE` / `DELETE` and authentication `LOGIN` / `LOGOUT`.
- Support **bulk operations with partial success**: one event per item
  (successful or failed), sharing a batch ID and a declared total. The batch
  result is derived from the stored events and is never `SUCCESS` while
  items are missing.
- Serve stored events to internal products through a read-only **REST query
  API** authenticated with **Keycloak**.
- Keep records **append-only**, with 90 days of hot retention measured from
  server receipt time, followed by verified archival.
- Expose health endpoints and Prometheus metrics for **Grafana**.

## Proposed architecture baseline

| Concern | Proposed choice |
|---|---|
| Application architecture | NestJS modular monolith (Node.js 24, TypeScript 6, ESM) |
| System of record | PostgreSQL (18.7 proposed; 17+ required) |
| Data access | Prisma ORM 7 plus raw SQL migrations |
| Event ingestion | RabbitMQ (4.4.1 proposed; 4.3+ required), at-least-once delivery with idempotent persistence |
| Query interface | Read-only REST API (`/v1`) |
| API authentication and authorization | Keycloak (OIDC bearer tokens) |
| Monitoring | Prometheus-format metrics for Grafana |
| Excluded initially | Redis, Kafka |

Every row is a proposal recorded in an ADR under [`docs/adr/`](docs/adr/).
All ADRs remain *Proposed* pending owner approval.

## Documentation

| Document | Purpose |
|---|---|
| [Technical team review](docs/technical-team-review.md) | **Entry point:** architecture, failure handling, security, open decisions, review questions |
| [Decision register](docs/decision-register.md) | Every open organizational and technical decision, with impact and milestone |
| [Documentation index](docs/README.md) | Reading paths, status vocabulary, authoritative document per topic |
| [Requirements](docs/requirements.md) | Baseline premises, functional and non-functional requirements, glossary |
| [Event contract](docs/event-contract.md) · [JSON Schema](docs/schemas/event.v1.schema.json) | Event taxonomy, rules, versioning; canonical machine-readable contract |
| [Architecture](docs/architecture.md) | Container view, modules, data flows |
| [Messaging](docs/messaging.md) | RabbitMQ topology, delivery semantics, outage handling |
| [Security](docs/security.md) | Trust boundaries, redaction, roles, threats, residual risks |
| [Data model](docs/data-model.md) | Tables, constraints, insert flow, batch derivation |
| [REST API](docs/api.md) · [OpenAPI](docs/schemas/openapi.v1.yaml) | Query API design; canonical machine-readable contract |
| [Retention](docs/retention.md) | Hot retention, verified archival, backup versus archive |
| [MVP scope](docs/mvp-scope.md) | Demo scope, acceptance criteria, deferred features |
| [Development](docs/development.md) | Conventions, local environment, toolchain, testing, phases |
| [ADRs](docs/adr/) | Architecture decision records 0001–0012 |
| [Reviews](docs/reviews/) | Phase 1.5 resolution report; 2026-12-06 documentation review |

## Repository layout

```text
.
├── .env.example          # Planned configuration names; safe placeholders only
├── .gitignore
├── README.md
└── docs/
    ├── README.md                 # Documentation index, status vocabulary
    ├── technical-team-review.md  # Entry point for the technical team
    ├── decision-register.md      # Open decisions (O1–O8, T1–T13, R-items)
    ├── requirements.md
    ├── event-contract.md
    ├── architecture.md
    ├── messaging.md
    ├── security.md
    ├── data-model.md
    ├── api.md
    ├── retention.md
    ├── mvp-scope.md
    ├── development.md
    ├── adr/              # Architecture decision records (0001–0012)
    ├── reviews/          # Review records
    └── schemas/          # Canonical machine-readable contracts
        ├── event.v1.schema.json
        └── openapi.v1.yaml
```

## Conventions

- **Status vocabulary:** Confirmed requirement, Proposed, Approved, Open
  question, Assumption, Production blocker; defined in the
  [documentation index](docs/README.md#status-vocabulary). Nothing is
  silently treated as an approved company requirement.
- **No invented environments:** no company-specific URLs, realm names or
  credentials appear in the documentation. `example.invalid` (RFC 2606) is
  used for all placeholders.
- **No secrets:** `.env` is git-ignored; `.env.example` contains variable
  names and safe placeholders only.
- **Changes require approval:** nothing is committed or pushed without
  explicit approval from the repository owner.

## Open decisions

The production blockers include:

- the producer-identity mechanism at the broker;
- product-level read scoping and auditing of reads;
- legal retention and holds;
- a mandatory Transactional Outbox;
- queue bounds and rejection budgets;
- backup and recovery policy.

Also open: peak throughput and maximum batch size, Keycloak role mapping,
the login/logout event source, the archive target, REST ingestion, the
toolchain approval, service naming ("centeralize" or "centralize") and the
license.

Full register: [docs/decision-register.md](docs/decision-register.md).

## License

Not yet decided. All rights reserved until the owner selects a license.
