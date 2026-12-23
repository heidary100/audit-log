# Centralized Admin Audit Logging Service

[![CI](https://github.com/heidary100/audit-log/actions/workflows/ci.yml/badge.svg)](https://github.com/heidary100/audit-log/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-24%20LTS-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A centralized administrative audit logging service designed for high-integrity event ingestion, fail-closed policy enforcement, append-only PostgreSQL persistence, and scoped read-only exploration — complete with a bilingual **Persian (RTL / Jalali calendar)** and **English (LTR)** web console.

> **Delivery semantics:** RabbitMQ quorum queues provide **at-least-once delivery** with bounded retries and dead-lettering; PostgreSQL deduplication stores each `eventId` **at most once**. This project does not claim *exactly-once* delivery.

---

## Key Highlights

- **Asynchronous, hardened ingestion pipeline** — NestJS 12 modular monolith consuming from RabbitMQ 4.4.1 quorum queues (`x-dead-letter-strategy: at-least-once`), strict JSON parsing (`@humanwhocodes/momoa`), RFC 8785 JCS canonicalization (`canonicalize`), JSON Schema 2020-12 validation (`ajv`), recursive secret redaction, and append-only PostgreSQL storage via Prisma 7.
- **Fail-closed Ed25519 policy attestation verifier** — An independent non-root workload (`verifier`) inspects broker policy state over the RabbitMQ Management API and issues short-lived Ed25519-signed attestations that gate the `consumer` before AMQP consumption begins.
- **Scoped OIDC authentication (Keycloak PKCE S256)** — API verifies RS256/ES256 JWTs via JWKS (`jose`), enforces issuer/audience/role claims, and supports explicit scoped read policies (`AUDIT_READ_SCOPE=scoped`). Console uses `keycloak-js` with strict Content Security Policy headers served by a dependency-free Node static proxy.
- **Bilingual admin console (fa/RTL & en/LTR)** — React 19, Vite 8, Tailwind CSS v4, responsive event explorer, batch outcome summaries, event detail drawer, built-in **Persian (Jalali) calendar** date picker, self-hosted variable fonts (`Vazirmatn`, `Plus Jakarta Sans`, `JetBrains Mono`), and Playwright + Axe accessibility tests.
- **100% per-file backend test coverage** — Vitest + `@vitest/coverage-v8` enforced globally **and per file** at **100%** across statements, lines, functions, and branches.
- **Contract-first & spec-driven** — Canonical JSON Schema (`docs/schemas/event.v1.schema.json`), OpenAPI 3.1 (`docs/schemas/openapi.v1.yaml`), and Policy Attestation schema (`docs/schemas/policy-attestation.v1.schema.json`) validated with Ajv and Redocly, backed by 12 ADRs and OpenSpec change specs.
- **Container hardening** — Four isolated non-root runtime workloads (distinct UIDs `10001`–`10004`) plus a one-shot migration profile with `read_only: true`, `cap_drop: [ALL]`, and `no-new-privileges:true`.
- **Observability out of the box** — Prometheus scrape config, alert rules, and provisioned Grafana dashboards (`infra/prometheus`, `infra/grafana`).

---

## Architecture

```mermaid
flowchart LR
  User["Admin Browser (fa/RTL, en/LTR)"] -->|HTTPS| Proxy["Reverse Proxy / TLS"]
  User -->|OIDC PKCE S256| Keycloak["Keycloak"]

  subgraph Internal["Isolated Docker Network (audit_network)"]
    Proxy -->|"/* & /v1/* -> :8080"| Console["console (UID 10004)"]
    Console -->|"/v1/* & /health/*"| API["api (UID 10001 :3100)"]
    Proxy -->|"direct API -> :3100"| API

    Producer["Producer Service"] -->|"AMQP 5672 (audit.events)"| RMQ["RabbitMQ 4.4.1 (Quorum)"]
    RMQ -->|"AMQP consume"| Consumer["consumer (UID 10002 :3101)"]
    Verifier["verifier (UID 10003 :3102)"] -->|"GET /api/* (15672)"| RMQ
    Verifier -.->|"Ed25519 attestation"| Consumer

    Consumer -->|"append-only writes"| PG[("PostgreSQL 16/17+")]
    API -->|"scoped read queries"| PG
    Prometheus["Prometheus"] -->|"metrics scrape"| API
    Prometheus -->|"metrics scrape"| Consumer
    Grafana["Grafana"] --> Prometheus
  end
```

---

## Monorepo Layout

```text
├── apps/
│   ├── api/                 # NestJS 12 API, gated ingestion consumer, Ed25519 verifier, Prisma schema & tests
│   └── console/             # React 19 + Vite 8 read-only web console (fa/en), static proxy & Playwright E2E
├── packages/
│   └── contracts/           # Contract tests validating canonical JSON Schema & OpenAPI 3.1 specs
├── config/                  # Example producer registry & scoped read policy JSON files
├── infra/                   # Local dev Docker Compose (Postgres, RabbitMQ, Keycloak, Prometheus, Grafana)
├── docs/                    # Architecture, ADRs (0001–0012), security, messaging, deployment guide & schemas
│   └── schemas/             # Canonical event.v1, openapi.v1, and policy-attestation.v1 contracts
├── openspec/                # OpenSpec specifications and change proposals
└── docker-compose.production.yml
```

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Backend & Consumer** | Node.js 24 LTS, TypeScript 6, NestJS 12, Prisma 7, PostgreSQL 16/17+, RabbitMQ 4.4.1 (`amqplib`), `ajv`, `canonicalize` (RFC 8785), `@humanwhocodes/momoa`, `jose` |
| **Frontend Console** | React 19, Vite 8, React Router 7, Tailwind CSS v4, `keycloak-js`, `lucide-react`, self-hosted variable fonts |
| **Testing & Quality** | Vitest + `@vitest/coverage-v8` (100% per-file backend thresholds), Playwright + `@axe-core/playwright`, ESLint, Redocly CLI |
| **Infrastructure & Ops** | Docker Compose, Keycloak OIDC, Prometheus, Grafana, GitHub Actions CI |

---

## Quick Start (Local Development)

### Prerequisites

- **Node.js >= 24** and **pnpm** (via Corepack)
- **Docker Engine** with **Docker Compose v2**

### 1. Install & configure environment

```bash
cp .env.example .env && cp .env.operator.example .env.operator
chmod 600 .env .env.operator
pnpm install --frozen-lockfile
```

Set a random `AUDIT_CURSOR_HMAC_KEY` in `.env` (see [`docs/development.md`](docs/development.md)).

### 2. Start infrastructure & bootstrap

```bash
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d postgres rabbitmq keycloak
pnpm -C apps/api db:bootstrap
pnpm -C apps/api db:migrate
pnpm -C apps/api broker:bootstrap
pnpm -C apps/api broker:policy:apply init
```

Follow [`docs/development.md`](docs/development.md) to generate local development Ed25519 verifier keys and initialize verifier/consumer state files, then start the full stack:

```bash
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml build api console grafana
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d --no-deps api consumer verifier console prometheus grafana
```

### 3. Run verification checks

```bash
pnpm typecheck          # Type-check all workspace packages
pnpm lint               # ESLint + console guard checks
pnpm contract           # Validate JSON Schema & OpenAPI 3.1 contracts
pnpm test:coverage      # Unit tests + coverage (100% per-file backend threshold)
pnpm -C apps/console test:server
```

For full production/staging deployment details, environment variable matrices, RabbitMQ quorum configuration, and key-custody procedures, see [`docs/deployment/deployment-guide.md`](docs/deployment/deployment-guide.md).

---

## Documentation

| Document | Description |
|---|---|
| [`docs/README.md`](docs/README.md) | Documentation index and reading paths |
| [`docs/architecture.md`](docs/architecture.md) | Container view, internal modules, and data flows |
| [`docs/event-contract.md`](docs/event-contract.md) | Event contract v1, validation rules, and batch semantics |
| [`docs/messaging.md`](docs/messaging.md) | RabbitMQ topology, delivery guarantees, retries, and DLQ |
| [`docs/security.md`](docs/security.md) | Trust boundaries, redaction, producer auth, and threat model |
| [`docs/data-model.md`](docs/data-model.md) | PostgreSQL schema, append-only design, and role separation |
| [`docs/api.md`](docs/api.md) | Query API behavior, pagination, ordering, and error model |
| [`docs/adr/`](docs/adr/) | Architecture Decision Records (0001–0012, all *Proposed*) |
| [`docs/decision-register.md`](docs/decision-register.md) | Open architectural and operational decisions |
| [`docs/deployment/deployment-guide.md`](docs/deployment/deployment-guide.md) | Full deployment, secret-file matrix, and operations runbook |

---

## License

This project is licensed under the [MIT License](LICENSE).
