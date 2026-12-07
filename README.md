# Admin Audit Logging Service

Centralized administrative audit logging for internal products: one service
that ingests, stores and serves audit events produced by administrative
operations across the organization's systems.

> **Status:** architecture and documentation baseline (Phases 1–1.6.2, plus
> the 2026-12-06 documentation review) with the **M1 foundation implemented**
> (pnpm workspace, NestJS API scaffold with health/metrics, isolated Docker
> Compose infrastructure, contract CI, React console scaffold). Ingestion,
> query API, authentication and the full console are **not implemented yet**.
> All ADRs remain *Proposed*; nothing is approved beyond the M1 implementation
> scope.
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
├── .opencode/            # Project agents and skills (orchestrator, builders, reviewers)
├── AGENTS.md             # Permanent engineering rules (spec-first, skills, 100% coverage)
├── apps/
│   ├── api/              # NestJS 12 modular monolith (M1 foundation: health, metrics, Prisma)
│   └── console/          # React + Vite + Tailwind audit console (M1 scaffold)
├── packages/
│   └── contracts/        # Ajv/Redocly contract suites against docs/schemas
├── infra/                # Isolated Docker Compose (PostgreSQL 5433, RabbitMQ 5672/15672)
├── docs/                 # Architecture, requirements, contracts, ADRs, reviews
├── .env.example          # Configuration names; safe development placeholders only
├── package.json          # pnpm workspace root (toolchain pins)
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## Current implementation state (M1 foundation)

Implemented and verified locally:

- pnpm workspace: Node.js 24, pnpm 12.17.0, TypeScript 6.0.3 strict,
  ESM/NodeNext, Vitest.
- NestJS 12 API scaffold with `/health/live`, `/health/ready`
  (PostgreSQL-only readiness) and `/metrics`.
- Isolated Compose infrastructure: PostgreSQL 18.7 on `127.0.0.1:5433`,
  RabbitMQ 4.4.1 on `127.0.0.1:5672` / `15672`, project-owned volumes.
- Contract CI: Ajv 2020-12 strict and Redocly; cross-contract checks read the
  OpenAPI source directly.
- React 19 + Vite 8 console scaffold on `127.0.0.1:5174` (Keycloak wiring,
  themes, API client skeleton, UI states).
- Backend coverage gate: 100% statements, lines, functions and branches,
  globally and per file.

**Not implemented:** ingestion, producer identity, redaction, persistence
models, query API, Keycloak realm and the full console (filters, pagination,
batch and detail views).

Local quick start (development only):

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d
pnpm install
pnpm typecheck && pnpm test && pnpm test:coverage && pnpm contract && pnpm lint
pnpm -C apps/api start        # http://127.0.0.1:3100
pnpm -C apps/console dev      # http://127.0.0.1:5174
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
