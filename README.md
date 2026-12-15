# Centralized Admin Audit Logging Service (`centeralize-admin-logs`)

> **Target scope:** **AUDIT-REF v0.1 Internal Staging Pilot Release Candidate** — primary DevOps deployment & operations handoff.
> **Authorization status:** Staging code, OpenSpec specification, Compose contracts, production Dockerfiles, and local/disposable verification are complete. **Staging provisioning, identity/custody decisions (`O7`, `T1`, `T14`), live migration, and deployment have NOT been executed.** Production hardening items (`T5`, `O2`, `T6`, `T7`, `O5`, `O6/T11`, `R-01`–`R-03`, and multi-node production RabbitMQ quorum `>= 3`) remain open; all 12 ADRs remain *Proposed*.

---

## Table of Contents

- [A. Project Overview](#a-project-overview)
- [B. Architecture and Topology](#b-architecture-and-topology)
- [C. Deployment Prerequisites](#c-deployment-prerequisites)
- [D. Environment Setup & Secret-File Matrix](#d-environment-setup--secret-file-matrix)
- [E. RabbitMQ Setup & Contract](#e-rabbitmq-setup--contract)
- [F. Database Preparation](#f-database-preparation)
- [G. Keycloak Setup](#g-keycloak-setup)
- [H. Build and Deployment](#h-build-and-deployment)
- [I. Post-Deployment Acceptance Tests](#i-post-deployment-acceptance-tests)
- [J. Rollback and Incident Response](#j-rollback-and-incident-response)
- [K. Security Boundaries](#k-security-boundaries)
- [L. DevOps Handoff Checklist & Staging Deployment Gate](#l-devops-handoff-checklist--staging-deployment-gate)
- [Local Development Quick Start & Documentation Index](#local-development-quick-start--documentation-index)

---

## A. Project Overview

Centralized administrative audit logging service that ingests, validates, redacts, stores, and serves administrative audit events (`CREATE`, `UPDATE`, `DELETE`, `LOGIN`, `LOGOUT`, including multi-item partial-success batches) produced by internal systems.

- **Core delivery guarantees:** RabbitMQ provides **at-least-once delivery** (`x-dead-letter-strategy: at-least-once`, bounded delivery limit `20` to DLQ), and PostgreSQL deduplication stores each `eventId` **at most once** (`audit_events_eventId_key`). Never claim *exactly-once* or *complete capture* while pre-broker mirroring lacks a Transactional Outbox (`O5` open).
- **Non-authoritative v0.1 pilot posture:** The first controlled staging integration runs as a **feature-flagged mirrored stream** (`AUDIT_MIRROR_ENABLED=false` by default in the producing application; enabled only after all staging acceptance checks pass). The producing product's existing audit mechanism remains authoritative. Mirror failures must never break business transactions; see [Mirrored Producer Integration Contract](docs/deployment/mirrored-producer-integration.md).
- **Internal Staging Pilot vs. Production Certification:**

| Dimension | v0.1 Staging Internal Pilot (`DEPLOYMENT_ENVIRONMENT=staging`) | Production Service (`DEPLOYMENT_ENVIRONMENT=production`) |
|---|---|---|
| Runtime hardening | `NODE_ENV=production` fail-closed guards active | Same + stricter cluster & custody gates |
| RabbitMQ quorum size | `RABBITMQ_QUORUM_GROUP_SIZE=1` permitted (single-node, **non-HA**) | Odd integer `>= 3` **strictly enforced** across multi-node cluster |
| Producer / reader scope | 1 controlled pilot product, explicit `PRODUCER_REGISTRY_FILE` + `AUDIT_READ_SCOPE=scoped` | Explicit `O1`/`T1` governance for every onboarded product |
| Signing-key custody (`T14`) | Non-production staging Ed25519 key with named custodian | Approved production `T14` custody, KMS/HSM/rotation/recovery policy |
| Open blockers | `O2` read audit, `T5` HMAC actors, `T7`/`R-03` backup SLO, `O5` outbox deferred | Require formal sign-off per [Decision Register](docs/decision-register.md) |

---

## B. Architecture and Topology

The production/staging contract ([`docker-compose.production.yml`](docker-compose.production.yml)) runs **four independent non-root runtime workloads** plus **one one-shot migration service** on the DevOps-owned external Docker network `audit_network`. Only `api` and `console` are exposed via Nginx/TLS reverse proxy; `consumer`, `verifier`, `postgres`, and `rabbitmq` are strictly internal to `audit_network`.

```mermaid
flowchart LR
  User["Admin Reader Browser (fa/RTL, en/LTR)"] -->|HTTPS| Nginx["DevOps Nginx / TLS Reverse Proxy"]
  User -->|OIDC PKCE S256| Keycloak["Keycloak (auth.example.com)"]

  subgraph Internal["audit_network (no direct container host ports published)"]
    Nginx -->|"/* & /v1/* -> :8080"| Console["centeralize-admin-logs-console (UID 10004)"]
    Console -->|"/v1/* & /health/*"| API["centeralize-admin-logs-api (UID 10001 :3100)"]
    Nginx -->|"direct API host -> :3100"| API

    Producer["Pilot Product Producer (mirror flag)"] -->|"AMQP 5672 (audit.events)"| RMQ["RabbitMQ 4.4.1 (quorum)"]
    RMQ -->|"AMQP consume"| Consumer["centeralize-admin-logs-consumer (UID 10002 :3101)"]
    Verifier["centeralize-admin-logs-verifier (UID 10003 :3102)"] -->|"GET /api/* (15672)"| RMQ
    Verifier -->|"writes signed attestation (0750)"| SharedVol["audit-policy-attestations / challenges"]
    SharedVol -->|":ro attestation read"| Consumer

    Migrate["centeralize-admin-logs-migrate (one-shot profile: migrate)"] -->|"DDL via audit_migrator"| PG[("PostgreSQL 16+")]
    API -->|"SELECT via audit_app"| PG
    Consumer -->|"INSERT / SELECT via audit_app"| PG
  end

  Prom["Prometheus / Grafana (trusted net)"] -->|"scrape /metrics"| API
  Prom -->|"scrape :3101/metrics & :15692"| Consumer
  Prom -->|"scrape :15692"| RMQ
```

| Workload / Service | Image & Target | Non-Root `UID:GID` | Internal Bind & Port | Host Ports | Role |
|---|---|---|---|---|---|
| `centeralize-admin-logs-migrate` | `API_IMAGE` (`target: api`) | `10001:10000` | N/A (`profiles: ["migrate"]`, `restart: "no"`) | None | Runs `./node_modules/.bin/prisma migrate deploy` in `/app/apps/api` using `audit_migrator` before runtime startup |
| `centeralize-admin-logs-verifier` | `VERIFIER_IMAGE` (`target: verifier`) | `10003:10000` | `127.0.0.1:3102` (loopback only) | None | Queries RabbitMQ Management API read-only; signs challenge attestations using `private.pem`; exposes `/health/live`, `/health/ready`, `/metrics` on loopback |
| `centeralize-admin-logs-api` | `API_IMAGE` (`target: api`) | `10001:10000` | `0.0.0.0:3100` | None (via Nginx) | Keycloak-authenticated `/v1/events`, `/v1/events/:eventId`, `/v1/producers/:producerId/batches/:batchId`; public `/health/live`, `/health/ready`, `/metrics` |
| `centeralize-admin-logs-consumer` | `CONSUMER_IMAGE` (`target: consumer`) | `10002:10000` | `0.0.0.0:3101` | None | Attests policy via verifier files before connecting to RabbitMQ; validates, redacts, deduplicates & persists events/rejections; exposes `:3101/health/*` & `:3101/metrics` |
| `centeralize-admin-logs-console` | `CONSOLE_IMAGE` | `10004:10000` | `0.0.0.0:8080` | None (via Nginx) | Static SPA + dependency-free `server.mjs`; enforces strict CSP/security headers & reverse-proxies `/v1/*` and `/health/*` to `API_UPSTREAM` |

---

## C. Deployment Prerequisites

1. **Container & Host Runtime:**
   - Docker Engine + Docker Compose v2 with access to external Docker network `audit_network`.
   - Base runtime images pinned cleanly (`node:24.21.0-bookworm-slim`), pnpm `12.17.0` cached under world-readable `COREPACK_HOME=/usr/local/share/corepack` for non-root UIDs under `read_only: true`.
   - All 4 workload images built from the **same source Git commit** and tagged consistently (e.g. `${CI_REGISTRY_IMAGE}/audit-<workload>:<COMMIT_SHA>`).
2. **External Services (DevOps / Identity Owned):**
   - **PostgreSQL 16+** (PG 17+ enforces `transaction_timeout`; PG 16 enforces both `statement_timeout` and `idle_in_transaction_session_timeout`) on `audit_network` with dedicated database (`audit_logs`) and backup/snapshot policy (`T7`/`R-03`).
   - **RabbitMQ `4.4.1-management`** on `audit_network` (`stream_queue` enabled, `max_message_size = 1048576` configured on broker, internal read-only management HTTP user for `verifier`). See [Section E](#e-rabbitmq-setup--contract).
   - **Keycloak** at `https://auth.example.com` with dedicated staging/production realm, confidential/public client setup, audience mapper, and scoped role(s). See [Section G](#g-keycloak-setup).
   - **Reverse Proxy / TLS (Nginx):** Routes staging origins (`audit.example.com` → console `:8080`, `api.audit.example.com` → api `:3100`; production `audit.example.com` / `api.audit.example.com`), enforces TLS, and blocks public access to `/metrics`, port `3101`, port `3102`, `15672`, and `15692`.
3. **Host Config / Key Files & State Directories:**
   - Server host files under `/srv/centeralize-admin-logs/config/{read-policy.json,producer-registry.json}` and `/srv/centeralize-admin-logs/keys/{keyring.json,verifier-private.pem}` bind-mounted into container paths `/etc/audit/read-policy.json`, `/etc/audit/producer-registry.json`, `/var/lib/audit/keys/keyring.json`, and `/var/lib/audit/verifier/private.pem`, plus initialized `sequence.json` and `accepted.json` in persistent Docker volumes (see [Secret & Config File Mounts](#secret-and-config-file-mounts)).

---

## D. Environment Setup & Secret-File Matrix

Workload environment validation is strictly **workload-scoped**:
- `centeralize-admin-logs-api` runs `validateApiEnv()` (`apps/api/src/app.module.ts` -> `apps/api/src/config/env.validation.ts`) — requires API/OIDC/cursor/DB settings; does **not** require `AMQP_CONSUMER_URL`, `RABBITMQ_*`, `PRODUCER_REGISTRY_FILE`, or `REJECTION_STORE_*`.
- `centeralize-admin-logs-consumer` runs `validateConsumerEnv()` (`apps/api/scripts/consumer.ts`) and `buildPolicyAttestationConsumerConfig()` — requires DB/AMQP/rejection/producer-registry/attestation settings; strips operator variables on startup via `stripConsumerOperatorEnvironment()` and does **not** require `AUDIT_CURSOR_HMAC_KEY`, `KEYCLOAK_*`, `AUDIT_READ_SCOPE`, or `AUDIT_READ_POLICY_FILE`.
- `centeralize-admin-logs-verifier` reads `buildPolicyAttestationVerifierConfig()`.
- `centeralize-admin-logs-console` bakes `VITE_*` variables into the static browser JS bundle at **image build time**; runtime `server.mjs` reads only `HOST`, `PORT`, `API_UPSTREAM`, and `KEYCLOAK_ORIGIN`.

> **Critical Vite Build-Time Warning:** Setting `VITE_KEYCLOAK_*` only in `console.env` at container runtime has **no effect** on the compiled React application in `audit-console`. Every `VITE_*` variable MUST be passed as `--build-arg` when building `apps/console/Dockerfile.production`.

### GitLab CI Variable → Workload Env File Mapping (`platform/deploy-templates`)

Protected, environment-scoped GitLab CI/CD file-content variables map one-to-one onto the five Compose env files (Compose already overrides `NODE_ENV`, `HOST`, `PORT`, `API_UPSTREAM`, and fixed container file paths):

| Staging CI Variable | Production CI Variable | Target Env File | Contents / Scope |
|---|---|---|---|
| `STAGING_ENV` | `PRODUCTION_ENV` | `api.env` | API runtime env (`DEPLOYMENT_ENVIRONMENT`, `DATABASE_URL`, `KEYCLOAK_*`, `AUDIT_CURSOR_*`, `INGEST_*`, `QUERY_RATE_LIMIT_*`, `BATCH_*`) |
| `STAGING_CONSUMER_ENV` | `PRODUCTION_CONSUMER_ENV` | `consumer.env` | Consumer runtime env (`DEPLOYMENT_ENVIRONMENT`, `DATABASE_URL`, `AMQP_CONSUMER_*`, `RABBITMQ_*`, `REJECTION_STORE_*`, `INGEST_*`, `POLICY_ATTESTATION_*` shared/consumer) |
| `STAGING_VERIFIER_ENV` | `PRODUCTION_VERIFIER_ENV` | `verifier.env` | Verifier runtime env (`POLICY_ATTESTATION_MANAGEMENT_*`, `POLICY_ATTESTATION_KEY_ID`, `POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT`, `POLICY_ATTESTATION_*`) |
| `STAGING_CONSOLE_ENV` | `PRODUCTION_CONSOLE_ENV` | `console.env` | Console **runtime** env only (`KEYCLOAK_ORIGIN`; `HOST`/`PORT`/`API_UPSTREAM` are set by Compose) |
| `STAGING_MIGRATE_ENV` | `PRODUCTION_MIGRATE_ENV` | `migrate.env` | One-shot migration env (`DATABASE_MIGRATION_URL` using `audit_migrator` only) |
| `STAGING_VITE_KEYCLOAK_URL`, `STAGING_VITE_KEYCLOAK_REALM`, `STAGING_VITE_KEYCLOAK_CLIENT_ID` | `PRODUCTION_VITE_KEYCLOAK_URL`, `PRODUCTION_VITE_KEYCLOAK_REALM`, `PRODUCTION_VITE_KEYCLOAK_CLIENT_ID` | *(Docker build args)* | Baked at Console image build time only (`VITE_API_BASE_URL=""` and `VITE_AUTH_DISABLED=false` are passed by `deploy-templates`) |

### 1. API (`api.env`) & Consumer (`consumer.env`) Runtime Variables (`apps/api/src/config/env.validation.ts`, `oidc-config-guards.ts`)

| Variable | Req (Prod) | Workloads | Phase | Secret? | Format / Constraints | Safe Example / Placeholder | Supplier | Failure When Missing / Invalid |
|---|---|---|---|---|---|---|---|---|
| `NODE_ENV` | Req | Migrate, API, Consumer, Verifier, Console | Runtime | No | `'development'\|'test'\|'production'` (Compose sets `'production'`) | `production` | Compose | `Invalid environment: NODE_ENV is required` / `must be one of ...` |
| `DEPLOYMENT_ENVIRONMENT` | Req | API, Consumer, Bootstrap | Runtime | No | `'staging'\|'production'` (`'development'` refused in `NODE_ENV=production`) | `staging` | DevOps | `DEPLOYMENT_ENVIRONMENT is required in production` / `=development is refused` |
| `HOST` | Opt (`127.0.0.1`) | API | Runtime | No | `'127.0.0.1'\|'0.0.0.0'` (Compose sets `'0.0.0.0'`) | `0.0.0.0` | Compose | `HOST must be exactly 127.0.0.1 or 0.0.0.0` |
| `PORT` | Opt (`3100`) | API | Runtime | No | Integer `1..65535` (Compose sets `'3100'`) | `3100` | Compose | `PORT must be an integer between 1 and 65535` |
| `APP_ROOT` | Opt (image sets `/app`) | API, Consumer, Verifier | Runtime | No | Absolute directory path | `/app` | Dockerfile | `APP_ROOT must be an absolute path` |
| `DATABASE_URL` | Req | API, Consumer | Runtime | **Secret** | `postgres(ql)://audit_app:<pw>@<host>:<port>/<db>?schema=public`; non-loopback, no placeholders | `postgresql://audit_app:<SECRET>@<DB_HOST>:5432/audit_logs?schema=public` | DevOps | `must authenticate as exactly audit_app` / `O7` placeholder refusal |
| `DB_BOOTSTRAP_CREATEDB` | Opt (`false`) | API, Consumer, Bootstrap | Runtime | No | Boolean `'true'\|'false'`; `'true'` **refused** in `NODE_ENV=production` | `false` | DevOps | `development CREATEDB bootstrap privilege is refused when NODE_ENV=production` |
| `AMQP_CONSUMER_USER` | Req | Consumer, Bootstrap | Runtime | No | Non-empty; refuses `audit-consumer-dev`, `*-dev`, `change_me`, `local-dev`, `example.invalid` | `audit-consumer-staging` | DevOps | `AMQP_CONSUMER_USER is required in production` / `(T1)` refusal |
| `AMQP_CONSUMER_URL` | Req | Consumer, Bootstrap | Runtime | **Secret** | `amqp://` or `amqps://` with username === `AMQP_CONSUMER_USER` & vhost path matching `<STAGING_VHOST>`; non-loopback | `amqp://<AMQP_CONSUMER_USER>:<SECRET>@rabbitmq:5672/<URL_VHOST_PATH>` | DevOps | `AMQP_CONSUMER_URL must authenticate as exactly <AMQP_CONSUMER_USER>` / placeholder refusal |
| `AMQP_PREFETCH` | Opt (`10`) | Consumer | Runtime | No | Integer `>= 1` | `10` | DevOps | `AMQP_PREFETCH must be an integer >= 1` |
| `AMQP_RECONNECT_INITIAL_MS` | Opt (`1000`) | Consumer | Runtime | No | Integer `>= 1`; `<= AMQP_RECONNECT_MAX_MS` | `1000` | DevOps | `must be an integer >= 1` / `AMQP_RECONNECT maximum must be >= initial` |
| `AMQP_RECONNECT_MAX_MS` | Opt (`30000`) | Consumer | Runtime | No | Integer `>= 1`; `>= AMQP_RECONNECT_INITIAL_MS` | `30000` | DevOps | `must be an integer >= 1` / range error |
| `CONSUMER_METRICS_HOST` | Opt (`127.0.0.1`) | Consumer | Runtime | No | `'127.0.0.1'\|'0.0.0.0'` (Compose sets `'0.0.0.0'`) | `0.0.0.0` | Compose | `CONSUMER_METRICS_HOST must be exactly 127.0.0.1 or 0.0.0.0` |
| `CONSUMER_METRICS_PORT` | Opt (`3101`) | Consumer | Runtime | No | Integer `1..65535` (Compose sets `'3101'`) | `3101` | Compose | `CONSUMER_METRICS_PORT must be an integer between 1 and 65535` |
| `RABBITMQ_EVENT_EXCHANGE` | Opt (`audit.events`) | Consumer, Bootstrap | Runtime | No | Non-empty string | `audit.events` | App Owner | `must be a non-empty string` |
| `RABBITMQ_EVENT_QUEUE` | Opt (`audit.events.ingest`) | Consumer, Bootstrap | Runtime | No | Non-empty string | `audit.events.ingest` | App Owner | `must be a non-empty string` |
| `RABBITMQ_ROUTING_KEY` | Opt (`audit.event.v1`) | Consumer, Bootstrap | Runtime | No | Non-empty string | `audit.event.v1` | App Owner | `must be a non-empty string` |
| `RABBITMQ_DLX` | Opt (`audit.events.dlx`) | Consumer, Bootstrap | Runtime | No | Non-empty string | `audit.events.dlx` | App Owner | `must be a non-empty string` |
| `RABBITMQ_DLQ` | Opt (`audit.events.dlq`) | Consumer, Bootstrap | Runtime | No | Non-empty string | `audit.events.dlq` | App Owner | `must be a non-empty string` |
| `RABBITMQ_DELIVERY_LIMIT` | Opt (`20`) | Consumer, Bootstrap | Runtime | No | Integer `>= 1` (verifier requires `20`) | `20` | App Owner | `RABBITMQ_DELIVERY_LIMIT must be an integer >= 1` |
| `RABBITMQ_QUORUM_GROUP_SIZE` | Opt (`1`, enforced by deployment env) | Consumer, Bootstrap | Runtime | No | Staging: `1` or odd `>= 3`; Production: odd `>= 3` | `1` (staging) / `3` (prod) | DevOps | `staging RABBITMQ_QUORUM_GROUP_SIZE must be 1 or an odd integer >= 3` / `production ... >= 3` |
| `RABBITMQ_MAX_LENGTH` | Req | Consumer, Bootstrap | Runtime | No | Integer `>= 1` (no default in `NODE_ENV=production`) | `100000` | DevOps / Owner | `Invalid environment: RABBITMQ_MAX_LENGTH is required` |
| `RABBITMQ_MAX_LENGTH_BYTES` | Req | Consumer, Bootstrap | Runtime | No | Integer `>= 1` (no default in `NODE_ENV=production`) | `104857600` | DevOps / Owner | `Invalid environment: RABBITMQ_MAX_LENGTH_BYTES is required` |
| `RABBITMQ_MAX_MESSAGE_SIZE` | Req | Consumer | Runtime | No | Must be **exact** integer `1048576` | `1048576` | DevOps / Owner | `RABBITMQ_MAX_MESSAGE_SIZE is required` / `must be exactly 1048576` |
| `PRODUCER_REGISTRY_FILE` | Req (`Compose sets`) | Consumer | Runtime | No | Non-empty path; in prod must be non-placeholder & not contain `.example.` | `/etc/audit/producer-registry.json` | App / Producer Owner | `PRODUCER_REGISTRY_FILE must be a non-placeholder path when NODE_ENV=production` |
| `EVENT_SCHEMA_PATH` | Opt (`docs/schemas/event.v1.schema.json`) | Consumer | Runtime | No | Schema path relative to `APP_ROOT` | `docs/schemas/event.v1.schema.json` | Image | `EVENT_SCHEMA_PATH must be a non-empty string` / load failure |
| `MAX_EVENT_PAYLOAD_BYTES` | Opt (`65536`) | Consumer | Runtime | No | Integer `1..65536` | `65536` | App Owner | `must be an integer between 1 and 65536` |
| `MAX_EVENT_JSON_DEPTH` | Opt (`32`) | Consumer | Runtime | No | Integer `1..32` | `32` | App Owner | `must be an integer between 1 and 32` |
| `INGEST_TRANSIENT_MAX_ATTEMPTS` | Opt (`3`) | Consumer | Runtime | No | Integer `>= 1` | `3` | App Owner | `must be an integer >= 1` |
| `INGEST_TRANSIENT_BACKOFF_MS` | Opt (`200,1000,5000`) | Consumer | Runtime | No | CSV integers `>= 0` | `200,1000,5000` | App Owner | `must be a comma-separated list of integers` |
| `INGEST_PROBE_INITIAL_MS` | Opt (`1000`) | Consumer | Runtime | No | Integer `>= 1`; `<= INGEST_PROBE_MAX_MS` | `1000` | App Owner | `must be an integer >= 1` / range error |
| `INGEST_PROBE_MAX_MS` | Opt (`30000`) | Consumer | Runtime | No | Integer `>= 1`; `>= INGEST_PROBE_INITIAL_MS` | `30000` | App Owner | `must be an integer >= 1` / range error |
| `REJECTION_STORE_MAX_ROWS` | Req | Consumer | Runtime | No | Integer `>= 1` (no prod default) | `5000` | App Owner | `REJECTION_STORE_MAX_ROWS is required` |
| `REJECTION_STORE_MAX_BYTES` | Req | Consumer | Runtime | No | Integer `>= 1` (no prod default) | `67108864` | App Owner | `REJECTION_STORE_MAX_BYTES is required` |
| `REJECTION_STORE_WRITE_RATE_PER_SECOND` | Req | Consumer | Runtime | No | Integer `>= 1` (no prod default) | `20` | App Owner | `REJECTION_STORE_WRITE_RATE_PER_SECOND is required` |
| `REJECTION_STORE_ALERT_RATIO` | Opt (`0.8`) | Consumer | Runtime | No | Float strictly `0 < r < 1` | `0.8` | App Owner | `must be greater than 0 and less than 1` |
| `REJECTION_STORE_RESEED_INTERVAL_SECONDS` | Opt (`60`) | Consumer | Runtime | No | Integer `>= 1` | `60` | App Owner | `must be an integer >= 1` |
| `KEYCLOAK_ISSUER_URL` | Req | API | Runtime | No | `https://` URL, non-loopback, not `/realms/audit-dev`, no placeholders | `https://auth.example.com/realms/<REALM>` | Identity Admin | `must use HTTPS` / `development realm audit-dev is refused` |
| `KEYCLOAK_CLIENT_ID` | Req | API | Runtime | No | Non-empty; refuses `audit-service` & placeholders | `<STAGING_CLIENT_ID>` | Identity Admin | `KEYCLOAK_CLIENT_ID is required in production` / dev value refused |
| `KEYCLOAK_AUDIENCE` | Req | API | Runtime | No | Non-empty; refuses `audit-service` & placeholders | `<STAGING_API_AUDIENCE>` | Identity Admin | `KEYCLOAK_AUDIENCE is required in production` / dev value refused |
| `KEYCLOAK_ROLE_SOURCE` | Req | API | Runtime | No | `'realm'\|'client'` | `realm` | Identity Admin | `KEYCLOAK_ROLE_SOURCE is required in production` |
| `KEYCLOAK_AUDIT_READ_ROLE` | Req | API | Runtime | No | Fallback role key; must still not equal `audit.read` or placeholders in prod | `<NON_DEFAULT_ROLE_LABEL>` | Identity Admin / Owner | `development OIDC client/role values are refused` |
| `KEYCLOAK_TOKEN_TYPE` | Req | API | Runtime | No | `'Bearer'` | `Bearer` | App Owner | `KEYCLOAK_TOKEN_TYPE is required in production` |
| `KEYCLOAK_JWKS_URI` | Opt (recommended) | API | Runtime | No | If set: `https://`, non-loopback, no placeholders; if unset, uses OIDC discovery | `https://auth.example.com/realms/<REALM>/protocol/openid-connect/certs` | Identity Admin | `must use HTTPS outside development/test` / discovery 503 |
| `KEYCLOAK_HTTP_TIMEOUT_MS` | **Req (Prod numeric)** | API | Runtime | No | Integer `>= 1` | `5000` | DevOps / Owner | `KEYCLOAK_HTTP_TIMEOUT_MS is required in production; development defaults are not inherited` |
| `KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS` | **Req (Prod numeric)** | API | Runtime | No | Integer `>= 1` | `300` | DevOps / Owner | Same explicit production numeric error |
| `KEYCLOAK_CLOCK_TOLERANCE_SECONDS` | **Req (Prod numeric)** | API | Runtime | No | Integer `>= 0` | `10` | DevOps / Owner | Same explicit production numeric error |
| `KEYCLOAK_ALLOWED_ALGORITHMS` | Req | API | Runtime | No | CSV from `{RS256,RS384,RS512,PS256,PS384,PS512,ES256,ES384,ES512}` (`HS*`/`none` blocked) | `RS256` | Identity Admin | `is required in production` / `unsupported or dangerous algorithm` |
| `AUDIT_READ_SCOPE` | Req (`Compose sets`) | API | Runtime | No | Must be `'scoped'` in prod (`'global'` & unset refused) | `scoped` | Compose / Owner | `NODE_ENV=production requires AUDIT_READ_SCOPE=scoped` |
| `AUDIT_READ_POLICY_FILE` | Req (`Compose sets`) | API | Runtime | No | Non-placeholder path, must not contain `.example.` | `/etc/audit/read-policy.json` | Compose / Owner | `AUDIT_READ_POLICY_FILE must be a non-placeholder path when NODE_ENV=production` |
| `AUDIT_SYNTHETIC_DATA_ONLY` | Opt (`false`) | API | Runtime | No | `'false'` in staging/prod (`'true'` only gates dev `global` scope) | `false` | Owner | `must be true or false` |
| `AUDIT_CURSOR_HMAC_KEY` | Req | API | Runtime | **Secret** | Canonical base64 decoding to `>= 32` bytes | `<BASE64_32_BYTES>` | DevOps | `must be canonical base64` / `at least 32 bytes` |
| `AUDIT_CURSOR_ACTIVE_KEY_ID` | Req | API | Runtime | No | Regex `/^[A-Za-z0-9._-]{1,64}$/` | `staging-cursor-1` | DevOps | `must be 1-64 characters from [A-Za-z0-9._-]` |
| `AUDIT_CURSOR_PREVIOUS_HMAC_KEY` | Opt | API | Runtime | **Secret** | Canonical base64 `>= 32` bytes; distinct from active; paired with `PREVIOUS_KEY_ID` | *(empty until rotation)* | DevOps | `must be configured together` / `must be distinct` |
| `AUDIT_CURSOR_PREVIOUS_KEY_ID` | Opt | API | Runtime | No | Same charset; distinct ID; paired with `PREVIOUS_HMAC_KEY` | *(empty until rotation)* | DevOps | `must be configured together` / `must be distinct` |
| `AUDIT_CURSOR_TTL_SECONDS` | **Req (Prod numeric)** | API | Runtime | No | Integer `1..86400` | `900` | App Owner | Explicit production numeric error / range error |
| `QUERY_RATE_LIMIT_WINDOW_SECONDS` | **Req (Prod numeric)** | API | Runtime | No | Integer `>= 1` | `60` | App / DevOps | Explicit production numeric error |
| `QUERY_RATE_LIMIT_MAX_REQUESTS` | **Req (Prod numeric)** | API | Runtime | No | Integer `>= 1` | `120` | App / DevOps | Explicit production numeric error |
| `QUERY_RATE_LIMIT_MAX_KEYS` | **Req (Prod numeric)** | API | Runtime | No | Integer `1..1000000` | `10000` | App / DevOps | Explicit production numeric error |
| `BATCH_STALE_AFTER_SECONDS` | **Req (Prod numeric)** | API | Runtime | No | Integer `>= 1` | `3600` | App Owner | Explicit production numeric error |
| `INGEST_VISIBILITY_LAG_SECONDS` | **Req (Prod numeric)** | API, Consumer | Runtime | No | Integer `>= 1`; `lag * 1000` MUST be **strictly `>`** `INGEST_TRANSACTION_TIMEOUT_MS` | `30` | App Owner | Explicit production numeric error / `strictly greater` |
| `INGEST_TRANSACTION_TIMEOUT_MS` | **Req (Prod numeric)** | API, Consumer, DB Bootstrap | Runtime | No | Integer `>= 1`; strictly `< lag * 1000`; must match `transaction_timeout` (PG 17+) or `statement_timeout` + `idle_in_transaction_session_timeout` (PG 16) on `audit_app` | `25000` | App / DevOps | Explicit production numeric / DB startup mismatch abort |
| `ENABLE_HSTS` | Opt (`false`) | API | Runtime | No | `'true'\|'false'` (note: Nginx TLS termination typically adds HSTS externally) | `false` | DevOps | `ENABLE_HSTS must be true or false` |

### 2. Verifier (`verifier.env`) & Consumer Attestation Variables (`policy-attestation-runtime-config.ts`)

| Variable | Req (Prod) | Workloads | Secret? | Format / Constraints | Safe Example / Placeholder | Supplier | Failure Behavior |
|---|---|---|---|---|---|---|---|
| `POLICY_ATTESTATION_T14_DECISION_REFERENCE` | **Req** | Verifier, Consumer | No | Non-empty owner/staging decision reference (`>= 1` char) | `AUDIT-STAGING-T14-KEY-CUSTODY` | App Owner | `T14 signing-key custody and production authorization remain unresolved` |
| `POLICY_ATTESTATION_SAME_UID` | Req (`Compose sets false`) | Verifier, Consumer | No | Must be `'false'` in `NODE_ENV=production` | `false` | Compose | `same-uid development mode is refused when NODE_ENV=production` |
| `POLICY_ATTESTATION_VERIFIER_UID` | Req (`Compose sets 10003`) | Verifier, Consumer | No | Integer `>= 0`, `!== CONSUMER_UID` | `10003` | Compose | `VERIFIER_UID and CONSUMER_UID must be distinct` / `FILE_OWNER` |
| `POLICY_ATTESTATION_CONSUMER_UID` | Req (`Compose sets 10002`) | Verifier, Consumer | No | Integer `>= 0`, `!== VERIFIER_UID` | `10002` | Compose | Same |
| `POLICY_ATTESTATION_ENVIRONMENT` | Req | Verifier, Consumer | No | Non-empty string; must match between verifier & consumer | `staging` | DevOps | Required string / `ENV_MISMATCH` |
| `POLICY_ATTESTATION_BROKER_CLUSTER` | Req | Verifier, Consumer | No | Non-empty cluster name matching `verifier:fingerprint` | `audit-staging-rmq` | DevOps | Required string / `CLUSTER_MISMATCH` |
| `POLICY_ATTESTATION_VHOST` | Opt (`'/'`, **set explicitly if vhost != `/`**) | Verifier, Consumer | No | Exact RabbitMQ virtual host matching `RABBITMQ_VHOST` & `AMQP_CONSUMER_URL` | `<STAGING_VHOST>` | DevOps | `VHOST_MISMATCH` if mismatch |
| `POLICY_ATTESTATION_QUEUE` | Opt (`'audit.events.ingest'`) | Verifier, Consumer | No | Ingest queue name | `audit.events.ingest` | App Owner | `QUEUE_MISMATCH` / `QUEUE_MISSING` |
| `POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT` | Req | Verifier, Consumer | No | 64-hex SHA-256 generated via `verifier:fingerprint` | `<64_HEX_FROM_VERIFIER_FINGERPRINT>` | DevOps | `must be a 64-character hex SHA-256 digest` / `FINGERPRINT_MISMATCH` |
| `POLICY_ATTESTATION_CHALLENGE_DIR` | Req (`Compose sets`) | Verifier, Consumer | No | Absolute path outside repo, mode `2770`, owner `10002` | `/var/lib/audit/challenges` | Compose | `DIRECTORY_MODE` / `DIRECTORY_OWNER` |
| `POLICY_ATTESTATION_ATTESTATION_DIR` | Req (`Compose sets`) | Verifier, Consumer | No | Absolute path outside repo, mode `2750`, owner `10003` | `/var/lib/audit/attestations` | Compose | `DIRECTORY_MODE` / `DIRECTORY_OWNER` |
| `POLICY_ATTESTATION_KEYRING_FILE` | Req (`Compose sets`) | Verifier, Consumer | No | Absolute path outside repo; in distinct-UID mode **root-owned (`uid 0`)**, mode `0640`/`0440`/`0644`/`0444` (`10002`/`10003` & `0400`/`0600` refused) | `/var/lib/audit/keys/keyring.json` | Compose / DevOps | `FILE_OWNER` / `FILE_MODE` / `DIRECTORY_MODE` |
| `POLICY_ATTESTATION_CONSUMER_STATE_FILE` | Req (`Compose sets`) | Consumer only | No | Absolute path outside repo, parent `0700` owned by `10002`, initialized via `consumer:state:init` | `/var/lib/audit/consumer/accepted.json` | Compose / DevOps | Aborts consumer startup if missing or corrupt |
| `POLICY_ATTESTATION_REPLICA_ID` | Opt (`audit-consumer`) | Consumer only | No | Unique replica identifier if multiple consumer replicas share challenge/attestation storage | `audit-consumer-staging-1` | DevOps | Must be non-empty if set |
| `POLICY_ATTESTATION_KEY_ID` | Req | Verifier only | No | Key ID matching entry in `keyring.json` | `staging-verifier-1` | DevOps / Custodian | Fails verification (`KEY_UNKNOWN`) |
| `POLICY_ATTESTATION_PRIVATE_KEY_FILE` | Req (`Compose sets`) | **Verifier only** | **Secret** | Absolute path outside repo, mode `0400`/`0600`, owner `10003`, parent `0700` | `/var/lib/audit/verifier/private.pem` | Custodian / DevOps | Stripped from consumer; fails closed if missing/wrong owner/mode |
| `POLICY_ATTESTATION_SEQUENCE_FILE` | Req (`Compose sets`) | **Verifier only** | No | Absolute path outside repo, mode `0600`, owner `10003`, initialized via `verifier:sequence:init` | `/var/lib/audit/verifier/sequence.json` | Compose / DevOps | Stripped from consumer; fails closed if missing |
| `POLICY_ATTESTATION_LOCK_FILE` | Req (`Compose sets`) | **Verifier only** | No | Absolute path outside repo, parent `0700` owned by `10003` | `/var/lib/audit/verifier/verifier.lock` | Compose | Stripped from consumer; fails if live lock held |
| `POLICY_ATTESTATION_MANAGEMENT_URL` | Req | **Verifier only** | No | HTTP(S) URL with **no** embedded credentials/query/fragment | `http://rabbitmq:15672` | DevOps | Stripped from consumer; URL validation error |
| `POLICY_ATTESTATION_MANAGEMENT_USER` | Req | **Verifier only** | No | Non-empty read-only management username | `audit-policy-verifier` | DevOps | Stripped from consumer; required string |
| `POLICY_ATTESTATION_MANAGEMENT_PASSWORD` | Req | **Verifier only** | **Secret** | Non-empty password for verifier management account | `<SECRET>` | DevOps | Stripped from consumer; HTTP 401 probe failure |
| `POLICY_ATTESTATION_HEALTH_HOST` / `_PORT` | Opt (`127.0.0.1` / `3102`) | Verifier only | No | Host MUST be `'127.0.0.1'` (`localhost-only`) | `127.0.0.1` / `3102` | Dockerfile | `must be exactly 127.0.0.1` |
| `POLICY_ATTESTATION_MANAGED_POLICY_NAME`, `_PATTERN`, `_PRIORITY`, `_DELAYED_RETRY_TYPE`, `_MIN`, `_MAX`, `_DELIVERY_LIMIT`, `_DLX`, `_DLQ_ROUTING_KEY`, `_MAX_LENGTH`, `_MAX_LENGTH_BYTES`, `_OWNERSHIP_ALLOWLIST`, timing overrides (`_VERIFIER_INTERVAL_MS`, `_VERIFICATION_TIMEOUT_MS`, `_ATTESTATION_TTL_MS`, `_CHALLENGE_LIFETIME_MS`, `_STARTUP_WAIT_MS`, `_WATCHDOG_MS`, `_CLOCK_SKEW_MS`) | Opt (defaults match `broker:bootstrap` / `broker:policy:apply`) | Verifier (probe keys also for `verifier:fingerprint`) | No | Must match broker configuration (`DELIVERY_LIMIT=20`, `DELAYED_RETRY_TYPE='failed'`, `CHALLENGE_LIFETIME_MS <= 300000`) | Defaults (`audit.events.ingest.delayed-retry`, `^audit\.events\.ingest$`, `10`, `failed`, `1000`, `30000`, `20`, ...) | App / DevOps | Policy mismatch -> `fail-closed` attestation error |

### 3. Console Build-Time (`VITE_*`) & Runtime (`console.env`) Variables (`apps/console`)

| Variable | Req | Scope | Phase | Secret? | Format / Constraints | Safe Example | Supplier | Failure Behavior |
|---|---|---|---|---|---|---|---|---|
| `VITE_BUILD_TARGET` | Req (`Dockerfile` sets) | Console | **Build-time** | No | `'production'` | `production` | Dockerfile | `vite build` throws `BuildGuardError` |
| `VITE_KEYCLOAK_URL` | Req (`--build-arg`) | Console | **Build-time** | No | `https://` origin, non-loopback, no credentials, no placeholders | `https://auth.example.com` | Identity Admin | `Dockerfile` `RUN test -n` fails build; runtime guard rejects HTTP/loopback/placeholder |
| `VITE_KEYCLOAK_REALM` | Req (`--build-arg`) | Console | **Build-time** | No | Non-empty; not `'audit-dev'`, not placeholder | `<STAGING_REALM>` | Identity Admin | Build fails or runtime guard blocks auth UI |
| `VITE_KEYCLOAK_CLIENT_ID` | Req (`--build-arg`) | Console | **Build-time** | No | Non-empty; not `'audit-console'`, not placeholder | `<CONSOLE_CLIENT_ID>` | Identity Admin | Build fails or runtime guard blocks auth UI |
| `VITE_API_BASE_URL` | Opt (`""`) | Console | **Build-time** | No | Must be empty string `""` (`Dockerfile` checks `test -z`) | `""` | Dockerfile | `Dockerfile` build fails (`test -z`) |
| `VITE_AUTH_DISABLED` | Opt (`false`) | Console | **Build-time** | No | Must not be `'true'` (`test != true`) | `false` | Dockerfile | `Dockerfile` build fails & runtime guard refuses `true` |
| `HOST` / `PORT` | Opt (`0.0.0.0` / `8080`) | Console (`server.mjs`) | Runtime | No | Valid bind host & port `1..65535` | `0.0.0.0` / `8080` | Compose | `server.mjs` exits non-zero at startup |
| `API_UPSTREAM` | Req (`Compose sets`) | Console (`server.mjs`) | Runtime | No | `http(s)://host[:port]` origin (no path/creds/query) | `http://centeralize-admin-logs-api:3100` | Compose | Proxied `/v1` & `/health` fail `502` or startup validation exits |
| `KEYCLOAK_ORIGIN` | **Req for browser SSO** | Console (`server.mjs`) | Runtime (`console.env`) | No | `https://host[:port]` origin matching `VITE_KEYCLOAK_URL` (no path/creds) | `https://auth.example.com` | Identity / DevOps | `server.mjs` logs warning & CSP `connect-src`/`frame-src`/`form-action` lock to `'self'`, blocking Keycloak redirect/token/iframe calls |

### 4. One-Shot Database & Operator CLI Variables (`migrate.env` & Operator Shell)

| Variable | Command(s) | Secret? | Format / Constraint | Failure Behavior |
|---|---|---|---|---|
| `DATABASE_MIGRATION_URL` | `migrate` container (`prisma migrate deploy`), `db:status`, `db:bootstrap`, `prisma migrate diff` | **Secret** | `postgresql://audit_migrator:<pw>@<host>:<port>/<db>?schema=public` (`selectPrismaDatasourceUrl` never falls back to `DATABASE_URL`) | `DATABASE_MIGRATION_URL is required for Prisma migration commands` |
| `DATABASE_BOOTSTRAP_URL` | `pnpm -C apps/api db:bootstrap` | **Secret** | Bootstrap superuser / `CREATEROLE` PostgreSQL URL | `DATABASE_BOOTSTRAP_URL is required` |
| `RABBITMQ_VHOST` | `broker:bootstrap`, `broker:policy:apply` / `verify` | No | Default `'/'`; **must** equal `<STAGING_VHOST>` (`POLICY_ATTESTATION_VHOST` and AMQP URL paths) | Used unvalidated by `encodeURIComponent(vhost)`; HTTP API 404 if vhost missing |
| `RABBITMQ_DEFAULT_USER` / `_PASS` | `broker:bootstrap` | `_PASS` **Secret** | Admin user/pass on RabbitMQ Management API | `RABBITMQ_DEFAULT_USER/PASS is required` |
| `RABBITMQ_MANAGEMENT_URL` | `broker:bootstrap` | No | Default `http://127.0.0.1:15672` | Connection error |
| `AMQP_BOOTSTRAP_URL` | `broker:bootstrap` | **Secret** | Must authenticate as exact username `'audit-bootstrap'` & match `<STAGING_VHOST>` | `must authenticate as exactly audit-bootstrap` |
| `AMQP_PRODUCER_USER` / `_URL` | `broker:bootstrap` | `_URL` **Secret** | Prod refuses unset/`-dev`/placeholders; URL user must match `AMQP_PRODUCER_USER` & `<STAGING_VHOST>` | `AMQP_PRODUCER_USER is required when NODE_ENV=production` / `-dev` refused |
| `RABBITMQ_POLICY_MANAGEMENT_URL`, `_MANAGER_USER`, `_MANAGER_PASSWORD`, `_AUDIT_FILE`, `_OWNERSHIP_ALLOWLIST`, `_APPROVED_QUEUES`, `_APPROVAL_REFERENCE` | `broker:policy:apply {init\|existing}`, `broker:policy:verify` | `_PASSWORD` **Secret** | Dedicated `policymaker` user distinct from default/AMQP accounts; audit file path outside repo; `APPROVAL_REFERENCE` required for `existing` | Fails closed on reused credentials, missing audit path, or policy mismatch |

### Secret and Config File Mounts

Every host file mounted in [`docker-compose.production.yml`](docker-compose.production.yml) lives on the server under `/srv/centeralize-admin-logs/` outside container images and maps to the fixed in-container path below:

| Host Env Variable | Server Host Path | Container Mount Path | Workload(s) | Required Owner (`UID:GID`) | Mode | Example / Initialization |
|---|---|---|---|---|---|---|
| `AUDIT_READ_POLICY_HOST_PATH` | `/srv/centeralize-admin-logs/config/read-policy.json` | `/etc/audit/read-policy.json:ro` | `api` only | `0:0` or `10001:10000` (readable by UID `10001`) | `0644` (or `0640` grp `10000`) | Model after [`config/audit-read-policy.example.json`](config/audit-read-policy.example.json); never name `.example.` in prod |
| `PRODUCER_REGISTRY_HOST_PATH` | `/srv/centeralize-admin-logs/config/producer-registry.json` | `/etc/audit/producer-registry.json:ro` | `consumer` only | `0:0` or `10002:10000` (readable by UID `10002`) | `0644` (or `0640` grp `10000`) | Model after [`config/producer-registry.staging.example.json`](config/producer-registry.staging.example.json) (`"developmentOnly": false`) |
| `AUDIT_PUBLIC_KEYRING_HOST_PATH` | `/srv/centeralize-admin-logs/keys/keyring.json` | `/var/lib/audit/keys/keyring.json:ro` | `verifier`, `consumer` | **`0:10000` (`root:audit`) or `0:0`** (in distinct-UID mode UID `10002`/`10003` & parent non-root owners are **refused**) | **`0640`/`0440` (`0:10000`) or `0644`/`0444` (`0:0`)** (`0400`/`0600` **refused**) | Ed25519 SPKI public key JSON `{ "keys": [{ "keyId": "<KEY_ID>", "publicKeyPem": "..." }] }` (`FILE_OWNER`/`FILE_MODE` fail-closed) |
| `AUDIT_VERIFIER_PRIVATE_KEY_HOST_PATH` | `/srv/centeralize-admin-logs/keys/verifier-private.pem` | `/var/lib/audit/verifier/private.pem:ro` | **`verifier` ONLY** | `10003:10000` (`verifier`) inside `0700` dir | `0400` / `0600` | Staging Ed25519 PKCS#8 private key generated on trusted admin host (see below) |
| Named vol `audit-policy-challenges` | *(Docker named volume)* | `/var/lib/audit/challenges` | `consumer` (`rw`), `verifier` (`rw`) | `10002:10000` (`consumer:audit`) | `2770` | Pre-created in `Dockerfile.production` |
| Named vol `audit-policy-attestations` | *(Docker named volume)* | `/var/lib/audit/attestations` (`:ro` on consumer) | `verifier` (`rw`), `consumer` (`ro`) | `10003:10000` (`verifier:audit`) | `2750` | Pre-created in `Dockerfile.production` |
| Named vol `audit-policy-verifier` | *(Docker named volume)* | `/var/lib/audit/verifier` | **`verifier` ONLY** | `10003:10000` (`verifier:audit`) | `0700` | Initialize `sequence.json` via `verifier:sequence:init --confirm` |
| Named vol `audit-policy-consumer` | *(Docker named volume)* | `/var/lib/audit/consumer` | **`consumer` ONLY** | `10002:10000` (`consumer:audit`) | `0700` | Initialize `accepted.json` via `consumer:state:init --confirm` |

Generate the staging Ed25519 keypair + keyring (staging non-production key only, recorded with `POLICY_ATTESTATION_T14_DECISION_REFERENCE`):

```bash
install -d -m 0750 -o 0 -g 10000 /srv/centeralize-admin-logs/keys
install -d -m 0755 -o 0 -g 0 /srv/centeralize-admin-logs/config
umask 077
openssl genpkey -algorithm ED25519 -out /srv/centeralize-admin-logs/keys/verifier-private.pem
openssl pkey -in /srv/centeralize-admin-logs/keys/verifier-private.pem -pubout -out /tmp/verifier-public.pem
# Build keyring.json containing keyId (matching POLICY_ATTESTATION_KEY_ID) and exact PEM string:
node -e 'const fs=require("node:fs"); console.log(JSON.stringify({keys:[{keyId:process.argv[1], publicKeyPem:fs.readFileSync("/tmp/verifier-public.pem","utf8")}]}, null, 2));' "staging-verifier-1" > /srv/centeralize-admin-logs/keys/keyring.json
chown 10003:10000 /srv/centeralize-admin-logs/keys/verifier-private.pem && chmod 0400 /srv/centeralize-admin-logs/keys/verifier-private.pem
# Must be root-owned (uid 0) and group-readable by GID 10000 (or world-readable 0444/0644 if uid:gid=0:0); /srv/centeralize-admin-logs/keys must also be root-owned and not group/world writable:
chown 0:10000 /srv/centeralize-admin-logs/keys/keyring.json && chmod 0440 /srv/centeralize-admin-logs/keys/keyring.json
rm -f /tmp/verifier-public.pem
```

### Staging/Production `.env` File Templates (Placeholder Values Only)

These templates list the exact workload-scoped keys expected in the GitLab CI variables (`STAGING_*` / `PRODUCTION_*`). Keys already fixed by [`docker-compose.production.yml`](docker-compose.production.yml) (`NODE_ENV`, `HOST`, `PORT`, `API_UPSTREAM`, `AUDIT_READ_SCOPE`, `AUDIT_READ_POLICY_FILE`, `PRODUCER_REGISTRY_FILE`, `CONSUMER_METRICS_*`, `POLICY_ATTESTATION_SAME_UID`, UIDs, and container file/volume paths) are omitted here unless noted:

<details>
<summary>Copy-paste templates for <code>migrate.env</code>, <code>api.env</code>, <code>consumer.env</code>, <code>verifier.env</code>, and <code>console.env</code></summary>

```dotenv
# === migrate.env (STAGING_MIGRATE_ENV / PRODUCTION_MIGRATE_ENV) ===
DATABASE_MIGRATION_URL=postgresql://audit_migrator:<SECRET>@<DB_HOST>:5432/audit_logs?schema=public

# === console.env (STAGING_CONSOLE_ENV / PRODUCTION_CONSOLE_ENV) ===
# Compose sets HOST=0.0.0.0, PORT=8080, API_UPSTREAM=http://centeralize-admin-logs-api:3100.
# Set VITE_KEYCLOAK_* at Console image build time via --build-arg, not here.
KEYCLOAK_ORIGIN=https://auth.example.com

# === api.env (STAGING_ENV / PRODUCTION_ENV) ===
DEPLOYMENT_ENVIRONMENT=staging
DATABASE_URL=postgresql://audit_app:<SECRET>@<DB_HOST>:5432/audit_logs?schema=public
DB_BOOTSTRAP_CREATEDB=false
KEYCLOAK_ISSUER_URL=https://auth.example.com/realms/<REALM>
KEYCLOAK_CLIENT_ID=<STAGING_API_CLIENT_ID>
KEYCLOAK_AUDIENCE=<STAGING_API_AUDIENCE>
KEYCLOAK_ROLE_SOURCE=realm
KEYCLOAK_AUDIT_READ_ROLE=<NON_DEFAULT_ROLE_LABEL>
KEYCLOAK_TOKEN_TYPE=Bearer
KEYCLOAK_JWKS_URI=https://auth.example.com/realms/<REALM>/protocol/openid-connect/certs
KEYCLOAK_HTTP_TIMEOUT_MS=5000
KEYCLOAK_JWKS_CACHE_MAX_AGE_SECONDS=300
KEYCLOAK_CLOCK_TOLERANCE_SECONDS=10
KEYCLOAK_ALLOWED_ALGORITHMS=RS256
AUDIT_SYNTHETIC_DATA_ONLY=false
AUDIT_CURSOR_HMAC_KEY=<BASE64_32_BYTES>
AUDIT_CURSOR_ACTIVE_KEY_ID=staging-cursor-1
AUDIT_CURSOR_TTL_SECONDS=900
QUERY_RATE_LIMIT_WINDOW_SECONDS=60
QUERY_RATE_LIMIT_MAX_REQUESTS=120
QUERY_RATE_LIMIT_MAX_KEYS=10000
BATCH_STALE_AFTER_SECONDS=3600
INGEST_VISIBILITY_LAG_SECONDS=30
INGEST_TRANSACTION_TIMEOUT_MS=25000
ENABLE_HSTS=false

# === consumer.env (STAGING_CONSUMER_ENV / PRODUCTION_CONSUMER_ENV) ===
DEPLOYMENT_ENVIRONMENT=staging
DATABASE_URL=postgresql://audit_app:<SECRET>@<DB_HOST>:5432/audit_logs?schema=public
DB_BOOTSTRAP_CREATEDB=false
AMQP_CONSUMER_USER=audit-consumer-staging
AMQP_CONSUMER_URL=amqp://audit-consumer-staging:<SECRET>@rabbitmq:5672/<URL_VHOST_PATH>
AMQP_PREFETCH=10
AMQP_RECONNECT_INITIAL_MS=1000
AMQP_RECONNECT_MAX_MS=30000
RABBITMQ_EVENT_EXCHANGE=audit.events
RABBITMQ_EVENT_QUEUE=audit.events.ingest
RABBITMQ_ROUTING_KEY=audit.event.v1
RABBITMQ_DLX=audit.events.dlx
RABBITMQ_DLQ=audit.events.dlq
RABBITMQ_DELIVERY_LIMIT=20
# staging: 1 or odd >= 3; production: odd >= 3
RABBITMQ_QUORUM_GROUP_SIZE=1
RABBITMQ_MAX_LENGTH=100000
RABBITMQ_MAX_LENGTH_BYTES=104857600
RABBITMQ_MAX_MESSAGE_SIZE=1048576
REJECTION_STORE_MAX_ROWS=5000
REJECTION_STORE_MAX_BYTES=67108864
REJECTION_STORE_WRITE_RATE_PER_SECOND=20
INGEST_VISIBILITY_LAG_SECONDS=30
INGEST_TRANSACTION_TIMEOUT_MS=25000
POLICY_ATTESTATION_T14_DECISION_REFERENCE=<T14_DECISION_REFERENCE>
POLICY_ATTESTATION_ENVIRONMENT=staging
POLICY_ATTESTATION_BROKER_CLUSTER=audit-staging-rmq
POLICY_ATTESTATION_VHOST=<STAGING_VHOST>
POLICY_ATTESTATION_QUEUE=audit.events.ingest
POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT=<64_HEX_FROM_VERIFIER_FINGERPRINT>
POLICY_ATTESTATION_REPLICA_ID=audit-consumer-staging-1

# === verifier.env (STAGING_VERIFIER_ENV / PRODUCTION_VERIFIER_ENV) ===
POLICY_ATTESTATION_T14_DECISION_REFERENCE=<T14_DECISION_REFERENCE>
POLICY_ATTESTATION_ENVIRONMENT=staging
POLICY_ATTESTATION_BROKER_CLUSTER=audit-staging-rmq
POLICY_ATTESTATION_VHOST=<STAGING_VHOST>
POLICY_ATTESTATION_QUEUE=audit.events.ingest
POLICY_ATTESTATION_EXPECTED_POLICY_FINGERPRINT=<64_HEX_FROM_VERIFIER_FINGERPRINT>
POLICY_ATTESTATION_KEY_ID=staging-verifier-1
POLICY_ATTESTATION_MANAGEMENT_URL=http://rabbitmq:15672
POLICY_ATTESTATION_MANAGEMENT_USER=audit-policy-verifier
POLICY_ATTESTATION_MANAGEMENT_PASSWORD=<SECRET>
```

</details>

---

## E. RabbitMQ Setup & Contract

### 1. Observed Broker State vs. Unverified Prerequisites

From the owner-supplied RabbitMQ Management UI screenshot (`4.4.1`):
- **Observed facts:** RabbitMQ `4.4.1`, Erlang `29.2`, `0` connections, `0` channels, `8` default exchanges, `0` queues, `0` consumers; listeners on AMQP `5672`, Management HTTP `15672`, Prometheus `15692`, Erlang cluster `25672` (`15672` & `15692` web contexts bound to `0.0.0.0`).
- **Not established by the screenshot (must be verified by DevOps before starting verifier/consumer):**
  - Whether application users (`audit-bootstrap`, policy manager, producer, consumer, read-only verifier), vhost permissions, `audit.events` / `audit.events.dlx` / `audit.events.ingest` / `audit.events.dlq`, or the delayed-retry policy exist.
  - Whether feature flag `stream_queue` is enabled.
  - Whether `max_message_size = 1048576` is configured in RabbitMQ config.
  - Firewall / Nginx rules isolating `15672` and `15692` (binding to `0.0.0.0` inside a container is normal for Docker networking, **but DevOps must ensure neither `15672` nor `15692` is published to untrusted or public interfaces**; restrict to trusted admin/monitoring networks).

### 2. Canonical Staging Vhost, Accounts & Least-Privilege Permissions

- **Historical integration URL reconciliation (unresolved external prerequisite):**
  DevOps previously shared an earlier connection URL of the form:
  `amqp://centeralize-admin-logs:<REDACTED>@rabbitmq:5672/centeralize-admin-logs`
  (single shared username `centeralize-admin-logs`, named vhost `centeralize-admin-logs`).
  1. **Single shared account is NOT supported:** A single shared `centeralize-admin-logs` AMQP user is **not** interchangeable with the application's five distinct least-privilege accounts below. `broker:policy:apply` / `policy-config.ts` strictly forbid reusing credentials between administrator, bootstrap, producer, consumer, and `policymaker` accounts, and `broker:bootstrap` enforces separate producer (`write: ^audit\.events$`) vs. consumer (`read: ^audit\.events$|^audit\.events\.ingest$`) permissions.
  2. **Vhost matching contract (`<STAGING_VHOST>`):** In source code, `RABBITMQ_VHOST` (`broker/config.ts`, `policy-config.ts`) and `POLICY_ATTESTATION_VHOST` (`policy-attestation-runtime-config.ts`) default to `'/'`, whereas `AMQP_CONSUMER_URL` / `AMQP_PRODUCER_URL` encode the vhost in the URI path (`amqp://<user>:<SECRET>@<host>:5672/<url-encoded-vhost>`, where `/` or empty path means default vhost `/`). Every workload and operator CLI supports any valid named vhost (such as `/` or `centeralize-admin-logs`) **provided DevOps creates `<STAGING_VHOST>` beforehand** (`broker:bootstrap` does **not** create vhosts) and all five variables match `<STAGING_VHOST>`:
     - `RABBITMQ_VHOST=<STAGING_VHOST>` (for `broker:bootstrap`, `broker:policy:apply`, `broker:policy:verify`)
     - `POLICY_ATTESTATION_VHOST=<STAGING_VHOST>` (for `verifier:fingerprint`, `verifier`, and `consumer`)
     - `AMQP_BOOTSTRAP_URL`, `AMQP_PRODUCER_URL`, `AMQP_CONSUMER_URL` path suffix `/<URL_VHOST_PATH>` matching `<STAGING_VHOST>`
     - **Unresolved external prerequisite:** DevOps must confirm whether staging uses default vhost `/` or dedicated named vhost `centeralize-admin-logs` before running `broker:bootstrap`. The placeholder `<STAGING_VHOST>` is used below so no choice is silently assumed.
- **Note on `bootstrap.ts` permission regexes:** `PRODUCER_PERMISSIONS` (`^audit\.events$`) and `CONSUMER_PERMISSIONS` (`^audit\.events$|^audit\.events\.ingest$`) match the default exchange/queue names (`audit.events`, `audit.events.ingest`). Keep defaults unless customizing `bootstrap.ts`.

| Account | Example Name | Provisioned By | RabbitMQ Tags | `<STAGING_VHOST>` Permissions (`configure` / `write` / `read`) | Purpose & Boundary |
|---|---|---|---|---|---|
| Bootstrap principal | `audit-bootstrap` | `broker:bootstrap` (`AMQP_BOOTSTRAP_URL`, must equal `audit-bootstrap`) | `administrator` | `.*` / `.*` / `.*` | Operator-only initial setup (`broker:bootstrap`); never in runtime containers |
| Policy manager | `audit-policy-manager` *(via `RABBITMQ_POLICY_MANAGER_USER`)* | `broker:bootstrap` | `policymaker` *(never `administrator`)* | `^$` / `""` / `""` | Operator-only `broker:policy:apply` / `verify`: allowed to `PUT /api/policies/...`, HTTP `401` on `PUT /api/queues/...` |
| Producer (per pilot product) | `audit-example-admin-staging` *(via `AMQP_PRODUCER_USER`)* | `broker:bootstrap` | `""` (none) | `""` / `^audit\.events$` / `""` | Publishes `userId`-validated events to `audit.events` |
| Consumer runtime | `audit-consumer-staging` *(via `AMQP_CONSUMER_USER`)* | `broker:bootstrap` | `""` (none) | `""` / `""` / `^audit\.events$\|^audit\.events\.ingest$` | Consumes `audit.events.ingest` only |
| Verifier probe *(external!)* | `audit-policy-verifier` *(via `POLICY_ATTESTATION_MANAGEMENT_USER`)* | **Created externally by DevOps** *(NOT created by `broker:bootstrap`)* | **`monitoring`** *(least-privilege HTTP read-only)* | **`^$` / `^$` / `^$`** *(explicit zero-AMQP-access vhost record)* | Runs the 4 Management HTTP `GET` checks (`policy-verifier.ts`): HTTP `200` on `/api/policies/*`, `/api/operator-policies/*`, `/api/queues/*`; HTTP `401` on policy writes & `/api/queues/.../get`; zero AMQP read/write/configure (`^$`). *Note: omitting the vhost permission entry causes HTTP `404` on those vhost endpoints in RabbitMQ `4.4.1`.* |

### 3. Exact Verifier Management HTTP Calls

Derived from `apps/api/src/broker/policy-verifier-probe.ts` & `policy-service.ts` (`HttpManagementClient` HTTP Basic Auth — **never** `PUT`/`POST`/`DELETE`):
1. `GET /api/policies/<encoded-vhost>`
2. `GET /api/operator-policies/<encoded-vhost>`
3. `GET /api/queues/<encoded-vhost>/<encoded-queue>` (default `audit.events.ingest`)
4. `GET /api/queues/<encoded-vhost>?page=<n>&page_size=100&columns=name` (paginated queue inventory check)

### 4. Topology, Arguments & Policies Created by Bootstrap (`apps/api/src/broker/bootstrap.ts`, `policy.ts`)

`broker:bootstrap` creates idempotently:
- **Exchanges:** `audit.events` (`topic`, `durable: true`, `auto_delete: false`), `audit.events.dlx` (`fanout`, `durable: true`, `auto_delete: false`).
- **Ingest Queue:** `audit.events.ingest` (`durable: true`, `auto_delete: false`) with quorum arguments:
  - `x-queue-type: "quorum"`
  - `x-quorum-initial-group-size`: `1` (staging single-node) or odd `>= 3` (production)
  - `x-delivery-limit: 20`
  - `x-dead-letter-exchange: "audit.events.dlx"`
  - `x-dead-letter-routing-key: "audit.event.v1.dlq"`
  - `x-dead-letter-strategy: "at-least-once"`
  - `x-overflow: "reject-publish"`
  - `x-max-length: 100000`, `x-max-length-bytes: 104857600`
- **Dead-Letter Queue:** `audit.events.dlq` (`durable: true`, `auto_delete: false`, `x-queue-type: "quorum"`, `x-quorum-initial-group-size`).
- **Bindings:** `audit.events` → `audit.events.ingest` (`routing_key: audit.event.v1`); `audit.events.dlx` → `audit.events.dlq` (`routing_key: audit.event.v1.dlq`).
- **Delayed-Retry Policy (`broker:policy:apply init`):** creates policy `audit.events.ingest.delayed-retry` matching `^audit\.events\.ingest$` at priority `10` (`apply-to: quorum_queues`) with `delayed-retry-type: "failed"`, `delayed-retry-min: 1000`, `delayed-retry-max: 30000` (if merging into an existing policy, use `broker:policy:apply existing` with `RABBITMQ_POLICY_APPROVAL_REFERENCE`).

### 5. `stream_queue` Feature Flag, Payload Bounds & Quorum Rules

- **`stream_queue` feature flag (required):** RabbitMQ quorum queues require the [`stream_queue`](https://www.rabbitmq.com/docs/quorum-queues#dead-lettering) feature flag enabled to support `x-dead-letter-strategy: at-least-once` (verified in RabbitMQ `4.4.1` via `rabbitmqctl list_feature_flags --formatter json` before running `broker:bootstrap`). **Important:** RabbitMQ feature flags are **irreversible once enabled** (`stable` flags cannot be disabled later — see [RabbitMQ Feature Flags](https://www.rabbitmq.com/docs/feature-flags)). Do **not** blindly enable unrelated or experimental flags on an existing broker; verify `stream_queue` state read-only first (`rabbitmqctl list_feature_flags`). Note: runtime code in `policy-verifier-probe.ts` does not query feature flags directly; `broker:bootstrap` will fail queue declaration if `at-least-once` is unsupported.
- **Payload-size contract (honest source trace):**
  - Application ingestion rejects individual event payloads exceeding `MAX_EVENT_PAYLOAD_BYTES=65536` (`apps/api/src/validation/limits.ts`) and JSON nesting depth `> 32`.
  - Consumer/App env validation **requires** `RABBITMQ_MAX_MESSAGE_SIZE=1048576` (`apps/api/src/config/env.validation.ts`).
  - **Important verification fact:** Application runtime/bootstrap/verifier code checks the *environment variable* `RABBITMQ_MAX_MESSAGE_SIZE=1048576`, **but does NOT inspect or enforce RabbitMQ's `max_message_size` setting on the live broker**. Operations must verify/configure `max_message_size = 1048576` in RabbitMQ's broker configuration (`rabbitmq.conf`) if aligning broker frame limits with C-06 (`infra/rabbitmq.conf:11`).
- **Staging vs. Production Quorum Size:**
  - `DEPLOYMENT_ENVIRONMENT=staging`: `RABBITMQ_QUORUM_GROUP_SIZE=1` (or odd `>= 3`) is permitted for single-node staging RabbitMQ. **A single-member quorum queue is NOT highly available.**
  - `DEPLOYMENT_ENVIRONMENT=production`: strictly requires an **odd integer `>= 3`** (`env.validation.ts` and `bootstrap.ts` both refuse `1` or even sizes).
- Official RabbitMQ references: [Quorum Queues & Dead-Lettering](https://www.rabbitmq.com/docs/quorum-queues), [Feature Flags](https://www.rabbitmq.com/docs/feature-flags), [Management HTTP API & Permissions](https://www.rabbitmq.com/docs/management).

### 6. Bootstrap & Policy Commands (DevOps Broker Host vs. Operator Repo Shell)

Ensure `.env.operator` (`chmod 600`) defines `RABBITMQ_VHOST=<STAGING_VHOST>`, `POLICY_ATTESTATION_VHOST=<STAGING_VHOST>`, and all `AMQP_*` URLs pointing to `<URL_VHOST_PATH>` (never pass passwords inline in command arguments):

```bash
# === [Step A — Run ON the RabbitMQ host/container by DevOps] ===
# 1. Verify stream_queue feature flag and max_message_size (read-only; do NOT enable flags blindly):
rabbitmqctl list_feature_flags --formatter json
rabbitmq-diagnostics -q environment | grep max_message_size

# 2. If <STAGING_VHOST> is non-default (e.g. "centeralize-admin-logs"), create it and grant admin access first:
rabbitmqctl add_vhost "<STAGING_VHOST>"
rabbitmqctl set_permissions -p "<STAGING_VHOST>" "<RABBITMQ_DEFAULT_USER>" ".*" ".*" ".*"

# 3. Create the 5th external read-only verifier user (`monitoring` tag, deny-all `^$`/`^$`/`^$` AMQP perms):
rabbitmqctl add_user "audit-policy-verifier"   # prompts safely or use RabbitMQ HTTP API from secret store
rabbitmqctl set_user_tags "audit-policy-verifier" monitoring
rabbitmqctl set_permissions -p "<STAGING_VHOST>" "audit-policy-verifier" "^$" "^$" "^$"

# === [Step B — Run FROM the application repo / operator workstation against internal Management HTTP API] ===
# 4. Provision the 4 app-managed accounts (audit-bootstrap, policy-manager [policymaker], producer, consumer) and quorum topology:
NODE_ENV=production DEPLOYMENT_ENVIRONMENT=staging pnpm -C apps/api broker:bootstrap

# 5. Apply and verify delayed-retry policy (`init` for new vhost; `existing` + RABBITMQ_POLICY_APPROVAL_REFERENCE for shared vhost):
pnpm -C apps/api broker:policy:apply init
pnpm -C apps/api broker:policy:verify

# 6. Compute expected binding + 64-hex policy fingerprint (copy output into verifier.env & consumer.env):
pnpm -C apps/api verifier:fingerprint
```

---

## F. Database Preparation

Detailed operational reference: [`docs/deployment/database-migrations.md`](docs/deployment/database-migrations.md).

1. **Three-role separation (`apps/api/src/persistence/role-bootstrap.ts`, `prisma-url.ts`):**
   - `DATABASE_BOOTSTRAP_URL` (superuser / `CREATEROLE`): runs `db:bootstrap` once per database (`never` in runtime `.env` files).
   - `audit_migrator` (`DATABASE_MIGRATION_URL`): schema/DDL owner for `prisma migrate deploy` & `db:status` (`CREATEDB` refused in `NODE_ENV=production`; `selectPrismaDatasourceUrl` never falls back to `DATABASE_URL`).
   - `audit_app` (`DATABASE_URL`): least-privilege runtime (`USAGE` on schema/enums, `SELECT, INSERT` on `audit_events` & `ingestion_rejections`, sequence `USAGE, SELECT`; **zero** `UPDATE`/`DELETE`/`TRUNCATE`/`DDL`).
2. **PostgreSQL timeout requirement (PG 16+):** On PostgreSQL 17+, `db:bootstrap` sets `ALTER ROLE audit_app SET transaction_timeout = '<INGEST_TRANSACTION_TIMEOUT_MS>ms'`; on PostgreSQL 16 (where `transaction_timeout` does not exist), `db:bootstrap` sets both `statement_timeout` and `idle_in_transaction_session_timeout` to `<INGEST_TRANSACTION_TIMEOUT_MS>ms` (bounding statements and idle gaps separately; full cumulative transaction wall-clock capping remains PG 17+ per `R-09`). Both `api` and `consumer` verify the live role setting(s) at startup and fail closed if `0`, unset, or `> INGEST_TRANSACTION_TIMEOUT_MS`.
3. **Never** run migrations in `api` or `consumer` startup. Execute one-shot in strict order:
   1. **Verify backup/snapshot** (`T7`/`R-03`).
   2. **Load operator credentials safely from `chmod 600` env files** (never pass DB URLs or passwords inline in CLI history/`ps` args):
      ```bash
      set -a && source ./migrate.env && set +a   # provides DATABASE_MIGRATION_URL
      pnpm -C apps/api db:status
      ```
   3. **Run idempotent role bootstrap (new DB or `INGEST_TRANSACTION_TIMEOUT_MS` update only):**
      ```bash
      # Operator env file supplies DATABASE_BOOTSTRAP_URL, DATABASE_MIGRATION_URL, DATABASE_URL:
      set -a && source ./.env.operator && source ./migrate.env && source ./api.env && set +a
      NODE_ENV=production DB_BOOTSTRAP_CREATEDB=false INGEST_TRANSACTION_TIMEOUT_MS=25000 \
      pnpm -C apps/api db:bootstrap
      ```
   4. **Run one-shot migration job (`centeralize-admin-logs-migrate` receives ONLY `migrate.env` / `DATABASE_MIGRATION_URL`):**
      ```bash
      docker compose -f docker-compose.production.yml --profile migrate run --rm centeralize-admin-logs-migrate
      ```
      *(Runs `working_dir: /app/apps/api`, `command: ["./node_modules/.bin/prisma", "migrate", "deploy"]` under UID `10001` with `read_only: true`.)*
   5. **Verify post-migration state (as `audit_migrator` / `audit_app`):**
      - `pnpm -C apps/api db:status` (with `migrate.env` sourced) reports all 3 migrations (`20261207120000_init`, `20261207193000_add_batch_query_index`, `20261208010000_add_batch_null_check`) applied.
      - Drift check (`(cd apps/api && pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script)` with `migrate.env` sourced) prints `-- This is an empty migration.`.
      - As `audit_app`, `SHOW transaction_timeout;` (PG 17+) or both `SHOW statement_timeout;` and `SHOW idle_in_transaction_session_timeout;` (PG 16) match `< INGEST_VISIBILITY_LAG_SECONDS * 1000` (e.g. `25s`).

---

## G. Keycloak Setup

Derived verbatim from `apps/console/src/auth/` (`keycloak-options.ts`, `AuthController.ts`, `logout.ts`), `apps/console/public/silent-check-sso.html`, `apps/console/server.mjs`, `infra/keycloak/audit-dev-realm.json`, and `apps/api/src/auth/` (`token-verifier.ts`, `jwks-client.ts`, `role-extraction.ts`).

| Setting | Code Contract / Value | Staging Value | Production Value |
|---|---|---|---|
| Host / Protocol | HTTPS mandatory (`NODE_ENV=production`); no loopback | `https://auth.example.com` | `https://auth.example.com` |
| Console Origin | Served via DevOps Nginx/TLS | `https://audit.example.com` | `https://audit.example.com` |
| API Origin | Served via DevOps Nginx/TLS | `https://api.audit.example.com` | `https://api.audit.example.com` |
| Realm Name | Must **not** be `audit-dev` | `<STAGING_REALM>` (e.g., `example-staging`) | `<PROD_REALM>` |
| Console OIDC Client | Public SPA client (**Standard Flow + PKCE `S256`**, `responseMode: 'fragment'`, `checkLoginIframe: false`) | `<STAGING_CONSOLE_CLIENT_ID>` (not `audit-console`) | `<PROD_CONSOLE_CLIENT_ID>` |
| Valid Redirect URIs | Exact callback & silent-check paths (`AUTH_CALLBACK_PATH`, `SILENT_CHECK_PATH`): | `https://audit.example.com/auth/callback`<br>`https://audit.example.com/silent-check-sso.html` | `https://audit.example.com/auth/callback`<br>`https://audit.example.com/silent-check-sso.html` |
| Post-Logout Redirect URI | Exact root (`POST_LOGOUT_PATH = '/'`, custom top-level POST form to `end_session_endpoint`) | `https://audit.example.com/` | `https://audit.example.com/` |
| Web Origins | Exact console origin only (no `*`) | `https://audit.example.com` | `https://audit.example.com` |
| Audience / Protocol Mapper | `KEYCLOAK_AUDIENCE` must appear in access token `aud`; API rejects `audit-service` | `<STAGING_API_AUDIENCE>` (in `oidc-audience-mapper`, access token claim `true`) | `<PROD_API_AUDIENCE>` |
| Roles & Scope Mapping | `KEYCLOAK_ROLE_SOURCE=realm` reads `payload.realm_access.roles`; `'client'` reads `resource_access[KEYCLOAK_CLIENT_ID].roles`. Mapped via `AUDIT_READ_POLICY_FILE` | Dedicated scoped pilot role (e.g. `audit.pilot-product.read` mapped in `/etc/audit/read-policy.json`) | Per-product scoped roles via approved `O1` policy |
| Signing Algorithms | Asymmetric only (`RS256`, `RS384`, `RS512`, `PS*`, `ES*`) | `RS256` | `RS256` |
| Token Claims Checked by API | `iss === KEYCLOAK_ISSUER_URL`, `aud` includes `KEYCLOAK_AUDIENCE`, `exp` required, `typ === 'Bearer'`, non-empty `sub` | Same | Same |

> **CSP & Silent SSO Note:** `apps/console/server.mjs` serves `/silent-check-sso.html` + `/silent-check-sso.js` with `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'`, and serves the main app with `Content-Security-Policy` allowing `connect-src`, `frame-src`, and `form-action` to `KEYCLOAK_ORIGIN`. Ensure `KEYCLOAK_ORIGIN=https://auth.example.com` is set in `console.env`.

---

## H. Build and Deployment

### 1. Build All Four Production Images (Consistent `$COMMIT_SHA` Tag)

```bash
export COMMIT_SHA="$(git rev-parse HEAD)"   # Full 40-char Git commit SHA shared across all 4 images
export REGISTRY_PREFIX="<registry-host>/<group>/centeralize-admin-logs"

docker build --target api      -f apps/api/Dockerfile.production     -t "${REGISTRY_PREFIX}/audit-api:${COMMIT_SHA}" .
docker build --target consumer -f apps/api/Dockerfile.production     -t "${REGISTRY_PREFIX}/audit-consumer:${COMMIT_SHA}" .
docker build --target verifier -f apps/api/Dockerfile.production     -t "${REGISTRY_PREFIX}/audit-verifier:${COMMIT_SHA}" .

docker build -f apps/console/Dockerfile.production \
  --build-arg VITE_KEYCLOAK_URL="https://auth.example.com" \
  --build-arg VITE_KEYCLOAK_REALM="<STAGING_REALM>" \
  --build-arg VITE_KEYCLOAK_CLIENT_ID="<STAGING_CONSOLE_CLIENT_ID>" \
  --build-arg VITE_API_BASE_URL="" \
  --build-arg VITE_AUTH_DISABLED=false \
  -t "${REGISTRY_PREFIX}/audit-console:${COMMIT_SHA}" .
```

### 2. GitLab CI & DevOps Compose Integration

- `.gitlab-ci.yml` still includes `platform/deploy-templates` at moving **`ref: main`** (`/deployments/centeralize-admin-logs.yml`) and its `image-build` job currently **only builds** the four targets to ephemeral `:ci` tags (`audit-*-prod:ci` — it does **not** push/publish them to a container registry). **Action for DevOps:** pin `platform/deploy-templates` `ref` to an immutable commit SHA or release tag and add registry push/deploy wiring using all four image targets + full `$COMMIT_SHA`.
- Root [`docker-compose.production.yml`](docker-compose.production.yml) is the complete 5-service contract (`migrate` profile + `verifier`, `api`, `consumer`, `console` on external `audit_network`). All 5 services enforce `cap_drop: [ALL]`, `read_only: true`, `no-new-privileges:true`, zero host-published ports, explicit `env_file` (`required: false`) mappings, and required host-file mounts (`/srv/centeralize-admin-logs/config/read-policy.json` via `AUDIT_READ_POLICY_HOST_PATH` on `api`, `/srv/centeralize-admin-logs/config/producer-registry.json` via `PRODUCER_REGISTRY_HOST_PATH` on `consumer`, `/srv/centeralize-admin-logs/keys/verifier-private.pem` via `AUDIT_VERIFIER_PRIVATE_KEY_HOST_PATH` on `verifier`, and `/srv/centeralize-admin-logs/keys/keyring.json` via `AUDIT_PUBLIC_KEYRING_HOST_PATH` on `verifier` + `consumer`). DevOps keeps ownership of `audit_network`, Nginx/TLS, secrets injection, and environment-specific variable overrides without weakening any security control.

### 3. Validate Compose & Initialize Pre-Start Volume State

> **One-time fail-closed initializers (NOT idempotent no-ops):** Both `sequence:init --confirm` and `consumer:state:init --confirm` refuse to reset or overwrite an existing state file and **exit non-zero** if rerun after initialization. Only run them once when provisioning fresh `audit-policy-verifier` / `audit-policy-consumer` volumes.

```bash
# 1. Validate Compose interpolation (does not print secrets):
docker compose --profile migrate -f docker-compose.production.yml config --quiet

# 2. Initialize durable verifier sequence (one-time per fresh verifier volume):
docker compose -f docker-compose.production.yml run --rm --no-deps --entrypoint node \
  centeralize-admin-logs-verifier apps/api/dist-runtime/scripts/policy-verifier-recovery.js sequence:init --confirm

# 3. Initialize durable consumer acceptance state (one-time per fresh consumer volume):
docker compose -f docker-compose.production.yml run --rm --no-deps --entrypoint node \
  centeralize-admin-logs-consumer apps/api/dist-runtime/scripts/consumer-state-init.js --confirm
```

### 4. Deploy Order & Reverse Proxy Assumptions

1. Run one-shot migration: `docker compose -f docker-compose.production.yml --profile migrate run --rm centeralize-admin-logs-migrate`.
2. Start verifier first (`up -d centeralize-admin-logs-verifier`), wait until `healthy` (`127.0.0.1:3102/health/ready` == `200`).
3. Start API (`up -d centeralize-admin-logs-api`), wait until `healthy` (`http://centeralize-admin-logs-api:3100/health/ready` == `200`).
4. Start consumer (`up -d centeralize-admin-logs-consumer`) — `depends_on` verifier healthy; completes challenge/attestation before consuming RabbitMQ; wait until `:3101/health/ready` == `200`.
5. Start console (`up -d centeralize-admin-logs-console`) — `depends_on` API healthy; serves SPA + proxies `/v1/*` and `/health/*` to `http://centeralize-admin-logs-api:3100`.
6. **Nginx Reverse Proxy:**
   - `audit.example.com` → `http://centeralize-admin-logs-console:8080` (do NOT modify `Host` away from what Keycloak/SPA origin expects, or forward `X-Forwarded-Proto: https`).
   - `api.audit.example.com` → `http://centeralize-admin-logs-api:3100` (block `/metrics` at public edge; allow Prometheus on internal network only).

---

## I. Post-Deployment Acceptance Tests

Execute all **13** smoke checks on staging **while `AUDIT_MIRROR_ENABLED=false`** on the pilot producer:

1. **API health & readiness:** `curl -sS https://api.audit.example.com/health/live` & `/health/ready` return `200 {"status":"ok"}`.
2. **PostgreSQL connectivity:** `/health/ready` `200` proves `SELECT 1` succeeds as `audit_app`, and runtime timeout verification succeeded at startup.
3. **RabbitMQ connection & quorum type:** `rabbitmqctl list_queues name type arguments` (or internal Management UI) confirms `audit.events.ingest` and `audit.events.dlq` exist as type `quorum` with `x-dead-letter-strategy: at-least-once`.
4. **Verifier readiness & attestation:** `docker compose ... exec centeralize-admin-logs-verifier node -e "fetch('http://127.0.0.1:3102/health/ready').then(r=>process.exit(r.ok?0:1))"` exits `0`; verifier stdout shows `"result":"success"` attestation entries without secrets.
5. **Consumer readiness & subscription:** `docker compose ... exec centeralize-admin-logs-consumer node -e "fetch('http://127.0.0.1:3101/health/ready').then(r=>process.exit(r.ok?0:1))"` exits `0`; RabbitMQ shows `1` consumer on `audit.events.ingest` connected as `audit-consumer-staging`.
6. **Real synthetic test producer event accepted:** Publish one schema-valid test event via AMQP authenticating as the staging pilot producer user from `/etc/audit/producer-registry.json` (`userId` matching connection username, `mandatory: true`, wait for publisher `basic.ack`, no `basic.return`). *(Note: `pnpm -C apps/api producer:send` is hardcoded to `audit-producer-dev`; use a test script or the pilot producer client configured with the staging producer account.)*
7. **Persisted in PostgreSQL:** Confirm one row exists for that `eventId` in `audit_events` with the trusted `producerId` recorded and secret fields redacted. Also publish the same `eventId` a second time and verify `SELECT COUNT(*) ... WHERE "eventId" = '<uuid>'` remains `1`.
8. **Accessible via API (`401` unauthenticated check + authenticated `200`):** Confirm unauthenticated `GET /v1/events` returns `401`; with a valid staging reader bearer token containing the pilot role, `GET /v1/events` returns `200` containing the test `eventId`.
9. **Unauthorized cross-producer reads rejected:** Using the pilot reader token, confirm `GET /v1/events?producerId=<other-producer>` returns `403`, `GET /v1/producers/<other-producer>/batches/<uuid>` returns `403`, and `GET /v1/events/<other-producer-event-id>` returns `404`.
10. **Authorized scoped reads succeed:** `GET /v1/events?producerId=<pilot-producer>` and `GET /v1/events/<test-event-id>` return `200`, and paginated follow-up using `nextCursor` succeeds `200`.
11. **Keycloak login works:** Visit `https://audit.example.com/`, verify redirect to `https://auth.example.com/realms/<STAGING_REALM>/...`, sign in as the scoped staging reader, verify silent SSO / token refresh and sign-out back to `/`.
12. **Persian RTL default & English LTR console display:** Confirm initial `<html lang="fa" dir="rtl">` renders cleanly, locate the ingested test event in the explorer + open its detail view, and verify switching to English (`dir="ltr"`) works cleanly.
13. **Metrics & logs visibility:** On internal monitoring network, confirm `/metrics` on API (`:3100/metrics`) and consumer (`:3101/metrics`) expose Prometheus series (`audit_policy_attestation_total`, ingestion counters) and container logs emit structured errors/health transitions without secrets or raw payload bodies.

> **Acceptance Gate:** Only after **all 13 steps pass**, with explicit owner approval, toggle `AUDIT_MIRROR_ENABLED=true` on the single pilot product.

---

## J. Rollback and Incident Response

- **Immediate pilot kill switch (disable mirroring):** Set `AUDIT_MIRROR_ENABLED=false` in the pilot product environment/config and reload/restart the producer. Because v0.1 mirroring is non-authoritative, the product's authoritative audit logging continues unaffected.
- **Stop workloads without data loss:**
  ```bash
  docker compose -f docker-compose.production.yml stop centeralize-admin-logs-console centeralize-admin-logs-consumer centeralize-admin-logs-api centeralize-admin-logs-verifier
  ```
  **NEVER** run `docker compose down -v` (that destroys verifier sequence/keys/consumer acceptance volumes).
- **Roll back application containers to an earlier image SHA:**
  1. Re-export the previous verified `COMMIT_SHA` for all 4 images (`API_IMAGE`, `CONSUMER_IMAGE`, `VERIFIER_IMAGE`, `CONSOLE_IMAGE`).
  2. **Schema compatibility gate:** Confirm the prior release code is compatible with current database tables/constraints (all Phase 1–v0.1 migrations are additive). Do **not** blindly run `down` migrations.
  3. Pull/deploy previous images and restart in order (`verifier` → `api` → `consumer` → `console`).
- **Database migration failure mid-apply:**
  - `prisma migrate deploy` halts immediately without starting `api`/`consumer`. Inspect `_prisma_migrations` and job logs as `audit_migrator`. If partial DDL failed or a breaking schema rollout must be aborted, restore from the pre-migration backup snapshot (`T7`). **Note (`R-03`):** Events committed to PostgreSQL and ACKed on RabbitMQ **after** a backup snapshot are permanently lost if you restore an older DB snapshot; RabbitMQ cannot replay ACKed messages.
- **RabbitMQ outage or consumer backlog / DLQ growth:**
  - Producer mirror uses bounded timeouts/retries and logs/counts failures (`audit_mirror_failed`) without breaking business transactions.
  - Queued unacknowledged messages remain durable in `audit.events.ingest` (`durable: true`, `x-overflow: reject-publish`). Once RabbitMQ recovers, verify `verifier` health first, then check `consumer` `:3101/health/ready`.
  - Messages exhausting `x-delivery-limit=20` route to `audit.events.dlq` with `at-least-once` semantics. Inspect DLQ count/messages cautiously (`docs/messaging.md`); never blindly purge or auto-replay uninvestigated poison messages.

---

## K. Security Boundaries

- **Per-workload credential isolation:**
  - `migrate`: receives `DATABASE_MIGRATION_URL` (`audit_migrator`) only.
  - `verifier`: **only** container holding `/var/lib/audit/verifier/private.pem:ro` (`0400`, UID `10003`) and `POLICY_ATTESTATION_MANAGEMENT_USER/_PASSWORD` (`monitoring`, `^$`/`^$`/`^$` AMQP perms). Never exposed on Nginx.
  - `consumer`: receives `DATABASE_URL` (`audit_app`), `AMQP_CONSUMER_URL`, `PRODUCER_REGISTRY_FILE`, and read-only `/var/lib/audit/attestations:ro` + `/var/lib/audit/keys/keyring.json:ro`. Strips any accidentally injected operator/verifier env vars at startup (`stripConsumerOperatorEnvironment`).
  - `api`: receives `DATABASE_URL` (`audit_app`), `KEYCLOAK_*`, `AUDIT_CURSOR_HMAC_KEY`, and `/etc/audit/read-policy.json:ro`. Has **no** RabbitMQ credentials, **no** verifier signing key, **no** migration/DDL privileges.
  - `console`: has **zero** DB/AMQP/HMAC/signing credentials; reads only public static SPA + `API_UPSTREAM`/`KEYCLOAK_ORIGIN`.
- **Container OS hardening (`docker-compose.production.yml`):** Non-root UIDs `10001`–`10004` (`GID 10000`), `read_only: true` on all 5 services (`noexec,nosuid,nodev` `/tmp` `tmpfs` on backend/migrate; none on `console`), `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, zero host ports published.
- **Query isolation (`O1`) & Console hardening:** `NODE_ENV=production` refuses `AUDIT_READ_SCOPE=global` and `.example.` policy/registry files; API enforces `producerId IN (...)` across events list/detail, batch lookups (`403`/`404`), and HMAC cursor fingerprints (`scopeProducers`). Console enforces origin-form proxy SSRF allowlist (`/v1/*`, `/health/*` only, no redirects/cookies), restrictive CSP (`frame-ancestors 'none'`, `object-src 'none'`, `script-src 'self'`), and `X-Frame-Options`.
- **Signing-key custody (`T14`):** Use a dedicated staging Ed25519 key for staging pilot testing; never generate or commit production private keys in the developer workspace.

---

## L. DevOps Handoff Checklist & Staging Deployment Gate

### Role-Separated Handoff Checklist

- **DevOps:**
  - [ ] Pin `platform/deploy-templates` ref in `.gitlab-ci.yml` to an immutable SHA/tag and wire 4-image registry push/deploy pipeline (full `COMMIT_SHA`).
  - [ ] Confirm staging RabbitMQ `<STAGING_VHOST>` (`/` vs. `centeralize-admin-logs`), create `<STAGING_VHOST>` if non-default, verify `stream_queue` enabled & `max_message_size = 1048576`, provision external `audit-policy-verifier` (`monitoring` tag + `^$`/`^$`/`^$`), run `broker:bootstrap`, `broker:policy:apply init`, and `verifier:fingerprint`.
  - [ ] Provision external `audit_network`, Nginx/TLS vhosts (`audit.example.com`, `api.audit.example.com`), firewall blocking public `15672`/`15692`/`3101`/`3102`/`/metrics`.
  - [ ] Provision PostgreSQL 16+ (`db:bootstrap`, verified backup policy `T7`, `migrate.env` with `DATABASE_MIGRATION_URL`).
  - [ ] Provision staging Ed25519 key (`/srv/centeralize-admin-logs/keys/verifier-private.pem` `0400` `10003:10000`, root-owned `/srv/centeralize-admin-logs/keys/keyring.json` `0:10000` `0440`/`0640` inside `0750` `0:10000` dir), one-time `verifier:sequence:init`, `consumer:state:init`, and isolated `*.env` files (`STAGING_*`/`PRODUCTION_*`).
- **Application Owner:**
  - [ ] Approve final candidate commit on `master` and staging merge/deployment timing.
  - [ ] Record staging `POLICY_ATTESTATION_T14_DECISION_REFERENCE` and name the staging key custodian.
  - [ ] Approve `/srv/centeralize-admin-logs/config/read-policy.json` (mounted at `/etc/audit/read-policy.json`) role mapping for the first pilot reader group (`O1`).
  - [ ] Sign off on Section I acceptance tests before authorizing `AUDIT_MIRROR_ENABLED=true`.
- **Identity / Keycloak Administrator:**
  - [ ] Configure staging realm, public SPA console client (PKCE `S256`, exact redirect/logout URIs, Web Origins), API audience mapper, and pilot reader role on `auth.example.com` (`O7`).
  - [ ] Provide non-secret `VITE_KEYCLOAK_*` build args and `KEYCLOAK_*` runtime values.
- **Producer Integration Owner:**
  - [ ] Implement non-authoritative mirror adapter ([reference contract](docs/deployment/mirrored-producer-integration.md)) behind `AUDIT_MIRROR_ENABLED=false`.
  - [ ] Provide staging producer AMQP user + `(source.product, source.environment)` entry for `/srv/centeralize-admin-logs/config/producer-registry.json` (mounted at `/etc/audit/producer-registry.json`).

### Explicit 13-Step Staging Deployment Gate

1. **Commit and approve** final Phase 2 release candidate commit (`AUDIT-REF`).
2. **Confirm staging secrets & config** (`migrate.env`, `api.env`, `consumer.env`, `verifier.env`, `console.env`, `/srv/centeralize-admin-logs/config/read-policy.json`, `/srv/centeralize-admin-logs/config/producer-registry.json`, staging Ed25519 keypair + `keyring.json`, `T14` staging reference).
3. **Confirm RabbitMQ** `4.4.1`, agreed `<STAGING_VHOST>` (`/` vs `centeralize-admin-logs`), 5 least-privilege accounts (`audit-policy-verifier` `monitoring` + `^$`/`^$`/`^$`), `stream_queue` enabled, `max_message_size=1048576`, quorum queues + delayed-retry policy, and `verifier:fingerprint`.
4. **Confirm Keycloak** realm, SPA client, Web Origins, redirect URIs, audience mapper, and scoped reader role on `auth.example.com`.
5. **Confirm PostgreSQL** pre-migration backup/snapshot, `db:bootstrap`, `audit_migrator` vs `audit_app` roles, and `transaction_timeout`.
6. **Deploy migration job** (`docker compose -f docker-compose.production.yml --profile migrate run --rm centeralize-admin-logs-migrate`) & verify `db:status` + zero schema drift.
7. **Deploy Verifier** (`centeralize-admin-logs-verifier`) & confirm `/health/ready` `200`.
8. **Deploy API** (`centeralize-admin-logs-api`) & confirm `/health/ready` `200`.
9. **Deploy Consumer** (`centeralize-admin-logs-consumer`) & confirm attestation + `:3101/health/ready` `200`.
10. **Deploy Console & Nginx reverse proxy** (`centeralize-admin-logs-console`) & confirm TLS/SPA load.
11. **Execute all 13 end-to-end smoke tests** ([Section I](#i-post-deployment-acceptance-tests)).
12. **Keep `AUDIT_MIRROR_ENABLED=false`** on the pilot producer until every smoke test passes.
13. **Enable producer mirroring (`AUDIT_MIRROR_ENABLED=true`)** only after explicit owner sign-off.

---

## Local Development Quick Start & Documentation Index

For local M5.2 Compose development (`infra/docker-compose.yml` with synthetic Keycloak `127.0.0.1:8180` and `audit-reader` / `audit-reader-dev-password`), see [`infra/README.md` § M5.2](infra/README.md#m52-mvp-start-and-demonstration):

```bash
cp .env.example .env && cp .env.operator.example .env.operator && chmod 600 .env .env.operator
pnpm install --frozen-lockfile
# Generate AUDIT_CURSOR_HMAC_KEY in .env (docs/development.md §4.2)
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d postgres rabbitmq keycloak
pnpm -C apps/api db:bootstrap && pnpm -C apps/api db:migrate && pnpm -C apps/api broker:bootstrap
pnpm -C apps/api broker:policy:apply init
# Generate local dev verifier key + fingerprint, run verifier:sequence:init & consumer:state:init (docs/development.md)
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml build api console grafana
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d --no-deps api consumer verifier console prometheus grafana
```

### Repository Documentation

| Document | Purpose |
|---|---|
| [`docs/deployment/staging-pilot-log.md`](docs/deployment/staging-pilot-log.md) | Live secret-free execution log of completed & remaining staging pilot steps |
| [`docs/deployment/v0.1-pilot-release-readiness.md`](docs/deployment/v0.1-pilot-release-readiness.md) | v0.1 release-readiness snapshot & local verification summary |
| [`docs/deployment/devops-handoff.md`](docs/deployment/devops-handoff.md) | Verifier/consumer filesystem, UID/GID, and attestation runtime handoff |
| [`docs/deployment/database-migrations.md`](docs/deployment/database-migrations.md) | Role separation, pre/post migration checks, drift & restore boundaries |
| [`docs/deployment/mirrored-producer-integration.md`](docs/deployment/mirrored-producer-integration.md) | Non-authoritative feature-flagged mirror contract & adapter |
| [`docs/console-production-handoff.md`](docs/console-production-handoff.md) | Console build-time vs runtime config, CSP, and `/silent-check-sso.html` |
| [`docs/decision-register.md`](docs/decision-register.md) | Open organizational/technical items (`O1`–`O8`, `T1`–`T14`, `R-*`) & 2026-12-14 alignment (§6.2) |
| [`docs/technical-team-review.md`](docs/technical-team-review.md) · [`docs/architecture.md`](docs/architecture.md) · [`docs/messaging.md`](docs/messaging.md) · [`docs/security.md`](docs/security.md) | Architecture, RabbitMQ delivery semantics, and security baselines |
| [`docs/schemas/event.v1.schema.json`](docs/schemas/event.v1.schema.json) · [`docs/schemas/openapi.v1.yaml`](docs/schemas/openapi.v1.yaml) | Canonical event JSON Schema and Query OpenAPI contract |
| [`openspec/changes/v0-1-pilot-deployment-readiness/`](openspec/changes/v0-1-pilot-deployment-readiness/proposal.md) | Approved OpenSpec change delta for v0.1 pilot readiness |

### License

Not yet decided. All rights reserved until the owner selects a license.
