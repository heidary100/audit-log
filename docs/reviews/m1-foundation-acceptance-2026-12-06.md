# M1 Foundation — Acceptance Record (2026-12-06)

- **Milestone:** M1 — Foundation
- **Status:** **Accepted by the repository owner on 2026-12-06.**
- **Branch:** `master` at
  `13be32055f07ca6e839645ebd4d9a9b7e8dd1405` (`13be320`), tracking
  `origin/master`.
- **Scope of this record:** formal acceptance of the M1 implementation. This
  record does **not** approve any architecture decision, contract change or
  production deployment. All ADRs remain **Proposed**.

## 1. Owner acceptance

The repository owner accepted the M1 foundation on 2026-12-06 after the
independent QA and security reviews and the final verification gate described
below. Acceptance covers the M1 deliverables only: the pnpm workspace, the
NestJS API scaffold, the isolated Docker Compose infrastructure, the contract
CI workspace, and the React console scaffold.

**M1 acceptance is not production-readiness approval and does not approve any
ADR automatically.** The production blockers and open decisions in §10 remain
open.

## 2. M1 scope and deliverables

| Deliverable | State |
|---|---|
| pnpm workspace with pinned Node.js 24 / pnpm 12.17.0 / TypeScript 6.0.3 strict | Implemented |
| `apps/api` NestJS 12 modular-monolith scaffold | Implemented |
| `/health/live`, `/health/ready` (PostgreSQL-only readiness), `/metrics` | Implemented |
| Environment validation, bootstrap failure handling, root-`.env` loading | Implemented |
| Prisma 7.10.1 client configuration and smoke test (guarded to the project database) | Implemented |
| Isolated Docker Compose infrastructure (PostgreSQL 18.7, RabbitMQ 4.4.1) | Implemented |
| `packages/contracts` Ajv 2020-12 strict + Redocly contract suites | Implemented |
| CI pipeline: install → typecheck → test → coverage → contract → lint | Implemented |
| `apps/console` React 19 + Vite 8 + Tailwind 4 scaffold | Implemented |
| Backend 100% coverage gate (global and per-file) | Enforced |
| Ingestion, persistence models, query API, Keycloak realm, full console | **Not in M1** (M2–M5) |

## 3. Backend implementation summary

- NestJS 12.6.3 application under `apps/api`, ESM/NodeNext, TypeScript 6
  strict, Vitest 5.1.2 with `@vitest/coverage-v8`.
- Health endpoints: liveness and readiness; readiness probes PostgreSQL only
  and returns `application/problem+json` on failure (RFC 9457 body).
- Prometheus-format `/metrics` with a bounded registry.
- Configuration validated at startup: required strings, `NODE_ENV` restricted
  to `development` / `test` / `production`; the documented repository-root
  `.env` is the single environment source.
- Bootstrap failures are caught, logged structurally, and set
  `process.exitCode = 1`; `x-powered-by` is disabled (full security headers
  remain a Phase 5 item).
- Prisma 7.10.1 client; the smoke test refuses any database other than the
  project PostgreSQL on `127.0.0.1:5433/audit_logs`.
- Docker Compose publishes only loopback ports: PostgreSQL `127.0.0.1:5433`,
  RabbitMQ `127.0.0.1:5672` and `127.0.0.1:15672`; project-owned network and
  volumes.

## 4. Frontend implementation summary

- `apps/console`: React 19.3.1, Vite 8.4.1, Tailwind 4.3.5,
  `keycloak-js` 26.2.5, `react-router-dom` 7.18.7; development server on
  `127.0.0.1:5174`.
- Keycloak OIDC wiring with RFC 2606 `example-invalid` placeholders; no real
  realm, client or credentials.
- Development-only auth bypass (`VITE_AUTH_DISABLED`), default off, explicitly
  labelled as not production authentication; it sends no bearer token, so it
  cannot act as server authentication.
- Read-only REST API client and scaffold routes; no direct PostgreSQL or
  RabbitMQ access, no edit/delete controls, no token persistence.
- This is a scaffold only: the full event explorer, filters, pagination, batch
  and detail views remain M4 work.

## 5. Independent QA verdict

- **Reviewer:** `qa-reviewer` (read-only).
- **Model:** `opencode/deepseek-v4.1-flash-free`.
- **Verdict:** **ACCEPT M1.**
- All gates passed; backend coverage is 100% globally and per file
  (10/10 files fully covered); thresholds are unchanged and no
  coverage-ignore directives exist.
- Prior findings M-1 (environment coherence), M-2 (readiness media type) and
  L-1…L-6 are **closed**. L-7 is reduced to non-blocking Redocly warnings.

## 6. Independent security verdict

- **Reviewer:** `security-reviewer` (read-only).
- **Model:** `opencode/deepseek-v4.1-flash-free`.
- **Verdict:** **M1 is acceptable from a security standpoint.**
- Prior Low findings L-1 (`NODE_ENV` allowlist), L-2 (`strictDepBuilds` /
  minimal `allowBuilds`) and L-3 (`x-powered-by` disabled; helmet deferred)
  are **closed**. No Critical, High or Medium findings.
- Console controls verified: environment-only Keycloak configuration with
  placeholders, default-off and clearly labelled development bypass, no token
  persistence, no direct database/broker access, read-only UI, no committed
  secrets.
- No claim of HMAC identifier storage (T5), producer fault isolation (R-02),
  post-commit durability (R-03) or unverified producer identity (T1).

## 7. Tests and coverage

| Suite | Files | Tests | Result |
|---|---:|---:|---|
| `apps/api` | 8 | 57 | Pass |
| `apps/console` | 7 | 33 | Pass |
| `packages/contracts` | 2 | 26 | Pass |
| **Total** | **17** | **116** | **Pass** |

Backend coverage (`@vitest/coverage-v8`, `perFile: true`, thresholds 100):

| Metric | Result |
|---|---|
| Statements | **100% (84/84)** |
| Branches | **100% (29/29)** |
| Functions | **100% (18/18)** |
| Lines | **100% (76/76)** |
| Per-file | **100% — 10/10 source files fully covered** |

The console scaffold is measured at 78.15% statements but is **not** under the
backend coverage gate; the console is not claimed complete.

## 8. Contract validation

- Ajv 2020-12 strict with formats validates the embedded event examples and
  negative fixtures; the semantic `sequence < total` rule is covered.
- Source-based `$ref` checks confirm the OpenAPI event schema and parameter
  references resolve into `docs/schemas/event.v1.schema.json` without reading
  the bundle.
- Redocly lint: **0 errors**. Non-blocking warnings remain: 4 source warnings
  (`info-license`, 3× `operation-4xx-response`) and 25 bundle warnings
  (`no-unused-components` from the embedded event-schema `$defs`).
- Contract tests: 26 passed.

## 9. Infrastructure isolation and live smoke test

- Compose services healthy: `audit-postgres` and `audit-rabbitmq`.
- Published ports are loopback-only: `127.0.0.1:5433`, `127.0.0.1:5672`,
  `127.0.0.1:15672`.
- The unrelated `other-*` containers were not stopped, reused or modified.
- Live smoke test using only the repository-root `.env`:
  - `GET /health/live` → `200 {"status":"ok"}`
  - `GET /health/ready` with PostgreSQL up → `200 {"status":"ok"}`
  - `GET /health/ready` with PostgreSQL down → `503`,
    `Content-Type: application/problem+json`, RFC 9457 body
  - readiness after PostgreSQL recovery → `200`
  - `x-powered-by` header absent.

## 10. Known non-blocking warnings, follow-ups and open decisions

### Non-blocking warnings and follow-ups

- Redocly warnings listed in §8 remain; they are warnings, not defects.
- Console: no `apps/console/README.md` yet; scaffold coverage is partial;
  `BatchesRoute` is an intentional M4 placeholder.
- Before M4/M5: add a build-time assertion that `VITE_AUTH_DISABLED` is never
  `true` in a production build.
- Before Phase 5 dev-realm gating: require an explicit `NODE_ENV` in
  production rather than relying on the development default.
- A legacy, git-ignored `apps/api/.env` remains on disk; the root `.env` is the
  documented source and the legacy file is harmless.
- Cosmetic comment nit on the `NODE_ENV` default branch.

### Outstanding production blockers

From `docs/decision-register.md` (all remain open; no ADR is approved):

- **O1** — product-level read scoping.
- **O2** — auditing of audit-data reads.
- **O3** — legal retention, holds and data-subject obligations.
- **O5** — mandatory producer transactional outbox.
- **T1** — production producer-authentication mechanism.
- **T5** — HMAC scheme sign-off and key management (HMAC is **not**
  implemented).
- **T6** — queue capacity, DLQ policy and rejection-storage budgets.
- **T7** — backup retention, RPO/RTO and disaster recovery.

Key open decisions relevant to M2: **O6** (maximum batch size / throughput),
**T9** (numeric configuration), **R-01** (rejection-store identifier privacy),
**R-02** (rejection-store blast radius), **R-03** (durability boundary) and
**R-06** (concurrent batch-sequence classification). These are carried into
the M2 proposal as explicit dependencies, not silently resolved.

## 11. Git state

- Branch: `master` at
  `13be32055f07ca6e839645ebd4d9a9b7e8dd1405`, tracking its origin.
- Modified tracked files at acceptance time: `.env.example`, `.gitignore`,
  `README.md` and the five status-updated documents under `docs/`
  (`README.md`, `architecture.md`, `development.md`, `mvp-scope.md`,
  `technical-team-review.md`); 8 files, +128/−63.
- M1 scaffold files under `apps/`, `packages/`, `infra/`, `.opencode/` and the
  root configuration are untracked at acceptance time.
- **Nothing was staged, committed or pushed by the agents.** The repository
  owner commits explicitly.

## 12. Preservation and authority

- Previous review records
  (`docs/reviews/documentation-review-2026-12-06.md` and
  `docs/reviews/phase-1.5-resolution.md`) are preserved unchanged.
- `docs/` remains the approved architecture and requirements baseline.
- `docs/schemas/event.v1.schema.json` and `docs/schemas/openapi.v1.yaml`
  remain the canonical contracts.
- This record is an acceptance record, not an ADR and not a production
  readiness statement.
