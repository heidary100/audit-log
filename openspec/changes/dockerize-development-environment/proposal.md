# Proposal: Dockerize the Development Environment (M5.0)

## Why

The accepted M1–M4 stack runs the API, ingestion consumer and console on the
host, with only PostgreSQL, RabbitMQ and Keycloak in `infra/docker-compose.yml`.
That split is no longer adequate for M5:

- It requires host-installed Node.js, pnpm and build tooling to run the
  application components.
- It leaves API/consumer/console startup, health, migrations and broker
  bootstrap as manual host procedures.
- The current `AUDIT_READ_SCOPE=global` loopback guard rejects Docker service
  DNS names, so the application cannot run on a bridge network without an
  explicitly scoped development exception.
- Grafana has no collector, datasource, dashboard or provisioning; only
  Prometheus alert rules exist.
- The documented infrastructure and top-level README do not describe a
  single-command, reproducible development environment.

The goal is a complete, reproducible **development** environment where the
NestJS API, ingestion consumer, React/Vite console, PostgreSQL, RabbitMQ,
Keycloak, Prometheus and Grafana run through Docker Compose. This is not a
production deployment or a production-readiness certification.

## What Changes

- Add development-capable Docker images for the API and console; the consumer
  reuses the API image. M5 does not add a production API image target,
  production containerization or a production deployment path.
- Extend the `audit-infra` Compose project with API, consumer, console,
  initialization, Prometheus and Grafana services, preserving the existing
  PostgreSQL/RabbitMQ/Keycloak services, network and data volumes.
- Add one-shot bootstrap/migration services for database roles, Prisma
  migrations, RabbitMQ accounts/topology and the existing-realm Keycloak
  client configuration.
- Make API/consumer bind hosts, Vite's dev-server host and Vite's API proxy
  target configurable so containers bind `0.0.0.0` internally while all
  published host ports remain loopback-only.
- Add a narrowly scoped, code-defined development-only Compose endpoint
  allowlist to permit the exact `postgres:5432/audit_logs` (only
  `schema=public`), `rabbitmq:5672/` (default vhost `/`) and `keycloak`
  internal JWKS service endpoints under the existing
  development/global/synthetic-data gates. Validation checks both the raw URL string and the parsed/normalized
  components; any ambiguous or non-canonical representation (encoded or
  duplicate query names/values, empty query delimiters, fragments, unexpected
  userinfo, percent-encoded usernames, host casing/trailing dots, IP/IPv6
  literals, encoded or traversal-like JWKS paths)
  is rejected rather than silently normalized into an allowed endpoint.
  Production guards remain unchanged and must still fail closed.
- Add the matching exact, development-gated HTTP exception in the JWKS client
  for the internal Keycloak JWKS URL; `KEYCLOAK_JWKS_URI` is mandatory in the
  Compose configuration and must not silently fall back to discovery inside
  the API container.
- Keep the browser-facing Keycloak issuer at
  `http://127.0.0.1:8180/realms/audit-dev`; the API retrieves JWKS through
  `http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs` while
  preserving exact token issuer validation.
- Add Prometheus scraping for API, consumer and RabbitMQ metrics, explicitly
  enable RabbitMQ's Prometheus plugin, load and validate the existing alert
  rules, and provision a Grafana datasource and useful application dashboard
  on host port 3001. Prometheus uses 9090.
- Require operator-supplied Grafana and Keycloak admin credentials with no
  implicit `admin/admin` or other fallback for the Compose stack; credentials
  are passed through environment/stdin/headers, never argv or URLs.
- Define enforceable image provenance (D3): external base and infrastructure
  images use exact tags and verified immutable digests; locally built
  application images use deterministic project-owned tags; no floating tags;
  record build provenance, relevant base-image digests and the actual images
  and digests used in acceptance evidence. Do not invent digests: registry
  verification evidence is required, and unavailable verification is reported
  as unresolved rather than guessed.
- Add development HMR/watch mounts and commands, plus a consumer health
  strategy.
- Split and document runtime (`.env`) versus operator (`.env.operator`)
  configuration, including cursor-key generation, restrictive file permissions,
  synthetic-fixture versus real-secret classification and secret handling.
- Add the Keycloak data-volume migration prerequisite (D1): the current
  Keycloak container has no named data volume, so implementation must quiesce
  Keycloak, back up/copy the existing data with verified checksums, restore it
  into the new named volume, recreate the container and verify the existing
  realm, clients, users and relevant configuration with a retained rollback
  copy. If post-recreate verification fails, restore and re-verify the rollback
  copy before reporting; if backup, checksum or restore verification fails,
  implementation stops and reports without destructive or replacement
  operations. Any future synthetic re-import requires separate explicit owner
  approval.
- Configure the existing Keycloak `audit-console` client through one approved,
  idempotent, one-shot Keycloak Admin REST operation (D2). Document its
  preconditions and required privileges, exact intended changes, idempotency
  and verification, failure/rollback behavior, and the rule that existing
  clients are never unnecessarily recreated or replaced.
- Add a separate, explicitly test-only Compose E2E authentication
  configuration (D5), isolated from normal Compose development, never enabled
  in the normal console and never included in production configuration;
  document the boundary and prove it with positive and negative tests.
- Make Docker Compose the primary documented development workflow while
  retaining the host workflow as a fallback.
- Update `README.md`, `infra/README.md`, `docs/development.md`,
  `docs/security.md`, `docs/technical-team-review.md` and the decision register
  (C-16, D6; add C-16, record the 2026-12-09 D1–D6 approval and supersede
  D-M4-17 in full, including the operator `kcadm` path and the
  fresh-container/realm alternative, and remove the host `kcadm` path from
  `docs/security.md`) with setup, URLs, synthetic login, ingestion,
  exploration,
  Grafana, logs, health, troubleshooting, HMR, migrations, shutdown,
  persistence, destructive-operation warnings and the guarded Compose security
  exception (D6). The exception documentation must state the exact allowed
  endpoints and purpose, all development-only guards, why the exception
  exists, what it does not permit, the remaining shared-network exposure and
  why it is not a production security posture.

## Capabilities

### New Capabilities

- `development-environment`: the Dockerized development stack, its service
  topology, startup/health semantics, development hot reload, Keycloak/JWKS
  routing, guarded Compose endpoints, initialization, observability,
  configuration separation, persistence/reset safety, isolation and
  documentation.

### Modified Capabilities

- None. The M1–M4 API, event contract, console behavior and accepted
  specifications are unchanged. This change adds development-environment
  behavior and the minimal configuration/health seams needed to run it.

## Impact

**Application/configuration seams (implementation phase, not this proposal):**

- API `HOST` parsing and `main.ts` listen address.
- Consumer metrics/health host and `/health/live`/`/health/ready` endpoints.
- Development-only Compose endpoint allowlist in the audit-read policy, with
  positive and negative tests.
- Vite dev-server host, API proxy target and optional polling configuration.
- Consumer development watch command and health implementation.
- Dockerfiles, `.dockerignore`, Compose services, init services, Prometheus and
  Grafana provisioning.
- README and supporting infrastructure/development documentation.

**Not changed:** canonical event/OpenAPI contracts, database schema, D-M4
decisions other than the D-M4-17 client-configuration mechanism superseded by
D2, M1–M4 accepted behavior, backend coverage thresholds, production security
guards, ADR statuses or production deployment. M5 adds development
targets only and does not add a production API image target or production
containerization. The JWKS/allowlist changes are development-only gates;
production remains fail-closed.

**Owner-approved decisions and preserved constraints:**

- **D1 — Keycloak migration:** verified backup, copy, checksum, restore and
  rollback; preserve the existing realm, clients, users and relevant
  configuration; stop and report on verification failure; retain the rollback
  copy until integrity checks pass; supersede D-M4-17 in full for M5.0 (both
  the operator `kcadm` path and the fresh-container/realm alternative); any
  future synthetic re-import requires separate explicit owner approval.
- **D2 — Existing Keycloak client configuration:** one approved, idempotent,
  one-shot Admin REST operation using a dedicated narrow
  `KEYCLOAK_CONFIG_ADMIN_*` realm-management credential (no master/bootstrap
  fallback), with documented privileges, full-fixture changes, verification,
  failure/rollback and no unnecessary client recreation.
- **D3 — Image provenance:** external images exact tag plus verified immutable
  digest; locally built images deterministic project-owned tags; no floating
  tags; record provenance/base digests and actual images/digests; no invented
  digests; unavailable verification is reported as unresolved.
- **D4 — Host workflow:** Docker Compose is primary; the existing host
  workflow remains a supported fallback for now and is not removed or
  unnecessarily broken.
- **D5 — Compose E2E authentication:** separate explicitly test-only
  configuration, isolated from normal development, never bypassing auth in the
  normal console and never included in production; boundary proven by
  positive/negative tests.
- **D6 — C-16 residual:** document the exact development-only Compose endpoint
  exception and shared-network residual, including exact endpoints/purpose
  (`/audit_logs`, default AMQP vhost `/`, internal JWKS path), all guards
  including the code-defined/non-configurable allowlist, rationale,
  prohibitions, residual exposure and why it is not a production security
  posture.
- Docker bridge networking; no host networking.
- API/consumer bind `0.0.0.0` inside containers; published ports loopback-only.
- The Compose allowlist requires `NODE_ENV=development`,
  `AUDIT_READ_SCOPE=global` and `AUDIT_SYNTHETIC_DATA_ONLY=true`, validates
  exact approved endpoints in raw and parsed form, rejects arbitrary or
  ambiguous external endpoints, is unavailable in production and has
  positive/negative tests.
- Browser issuer `http://127.0.0.1:8180`; internal JWKS; exact issuer checks;
  real Keycloak token verification.
- Prometheus and Grafana included; useful dashboard; existing alert rules
  loaded and validated; Grafana 3001; Prometheus 9090.
- Gitignored `.env`/`.env.operator`; separated runtime/operator credentials;
  no production secrets; no secret values in reports/logs.
- Reuse PostgreSQL/RabbitMQ data and volumes; add Prometheus/Grafana volumes;
  normal lifecycle preserves data; destructive actions need separate owner
  approval; External resources untouched.
- Root README becomes the primary Docker development guide.

## Approval status

The owner approved decisions D1–D6 on 2026-12-09 and they are fixed for this
change. This proposal and its implementation are not yet accepted;
implementation waits for explicit M5.0 owner acceptance under the project
workflow.

## Acceptance traceability

Implementation must provide executable evidence for `AC-ENV-01`–`AC-ENV-12`
(plus `AC-ENV-05a`, `AC-ENV-05b`, `AC-ENV-05c` and `AC-ENV-06a`) against the
design, including
Compose validation/build/start, image provenance, real Keycloak
authentication, the D2 Admin REST idempotency/rollback evidence, M4
explorer/detail/batch workflows, the D5 test-only E2E boundary, ingestion
persistence, API/console hot reload, all three Prometheus targets, Grafana
datasource and dashboard, the D1 Keycloak migration/rollback record, restart
persistence, dependency outage/recovery, secret and External isolation,
documentation, and the unchanged backend 100% coverage gate.

No production-readiness claim is made. O1, O2, O7, T1, T5, T9 and R-09 remain
open; R-02/R-03 remain unresolved; all ADRs remain Proposed.
