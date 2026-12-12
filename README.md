# Admin Audit Logging Service

Centralized administrative audit logging for internal products: one service
that ingests, stores and serves audit events produced by administrative
operations across the organization's systems.

> **Status:** M5.2 development MVP implemented and verified locally: Docker
> Compose application stack, real Keycloak authentication, RabbitMQ ingestion,
> PostgreSQL persistence, read-only query API and React console, with the
> Grafana administrator credential repaired. This is a
> development/synthetic-data demonstration and not production readiness.
> Full M5.0 acceptance remains open; the M5.2 runbook records the demonstration
> and known operational limitations. All ADRs remain *Proposed*.
>
> **Start here:** [Technical team architecture review](docs/technical-team-review.md)
> and the [M5.2 runbook](infra/README.md#m52-mvp-start-and-demonstration).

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
│   ├── api/              # NestJS modular monolith: ingestion, persistence, query API, health/metrics
│   └── console/          # React + Vite + Tailwind read-only audit console
├── packages/
│   └── contracts/        # Ajv/Redocly contract suites against docs/schemas
├── infra/                # Isolated Docker Compose application stack (PostgreSQL/RabbitMQ/Keycloak/API/consumer/console/observability)
├── docs/                 # Architecture, requirements, contracts, ADRs, reviews
├── .env.example          # Runtime configuration names; safe development placeholders only
├── .env.operator.example  # Operator-only configuration names; safe development placeholders only
├── package.json          # pnpm workspace root (toolchain pins)
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

## Current implementation state (M5 development MVP)

Implemented and verified locally:

- pnpm workspace: Node.js 24, pnpm 12.17.0, TypeScript 6.0.3 strict,
  ESM/NodeNext, Vitest.
- RabbitMQ ingestion, producer identity, validation, redaction, persistence,
  batch derivation, rejection storage and at-least-once consumer flow.
- Read-only Keycloak-authenticated `/v1` query API, event detail and batch
  result endpoints with cursor pagination.
- React console with real Keycloak login, explorer filters, detail and batch
  views, themes and cursor pagination.
- Isolated Compose application stack: PostgreSQL 18.7, RabbitMQ 4.4.1,
  Keycloak 26.4.7, API, consumer, console, Prometheus and Grafana.
- Project-owned development images and a Prometheus scrape configuration with
  development alert rules.
- Backend and console coverage gates at 100% statements, branches, functions
  and lines, globally and per file.

This is still development/synthetic-data scope: T5 identifier storage is not
implemented, R-02/R-03 are unresolved, and production deployment, retention
automation, production observability and production security review remain out
of scope.

### Local quick start

The complete, reproducible runbook is
[`infra/README.md` § M5.2](infra/README.md#m52-mvp-start-and-demonstration).
The short form is:

```bash
cp .env.example .env
cp .env.operator.example .env.operator
chmod 600 .env .env.operator
pnpm install --frozen-lockfile
# Generate AUDIT_CURSOR_HMAC_KEY in .env as documented in docs/development.md §4.2.

# One-time infrastructure and schema/broker initialization:
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d postgres rabbitmq keycloak
pnpm -C apps/api db:bootstrap
pnpm -C apps/api db:status
pnpm -C apps/api db:migrate
pnpm -C apps/api broker:bootstrap

# Build and start the application services:
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml build api console grafana
CONSUMER_REJECTION_STORE_MAX_ROWS=5000 \
  docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml \
  up -d --no-deps api consumer console prometheus grafana
```

Open `http://127.0.0.1:5174/` and sign in with the synthetic development user
`audit-reader` / `audit-reader-dev-password`. Publish synthetic events through
`pnpm -C apps/api producer:send <event.json>`; never insert demonstration events
directly into PostgreSQL. Use `docker compose ... stop` to stop; named volumes
are preserved. Never run `docker compose down -v`.

For the existing populated workspace, do not repeat the one-time
`.env`/bootstrap/migration block above; use the
[existing-environment path](infra/README.md#a-existing-environment-this-workspace)
in the runbook. The Grafana administrator values are mapped explicitly by
Compose from `.env.operator`; they are never loaded wholesale into a service.


## Conventions

- **Status vocabulary:** Confirmed requirement, Proposed, Approved, Open
  question, Assumption, Production blocker; defined in the
  [documentation index](docs/README.md#status-vocabulary). Nothing is
  silently treated as an approved company requirement.
- **No invented environments:** no company-specific URLs, realm names or
  credentials appear in the documentation. `example.invalid` (RFC 2606) is
  used for all placeholders.
- **No secrets:** the local `.env` (runtime) and `.env.operator`
  (operator-only) are git-ignored; `.env.example` and
  `.env.operator.example` contain variable names and safe placeholders only.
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
