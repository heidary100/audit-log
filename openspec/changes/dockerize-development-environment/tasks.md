# Tasks

> Specification work only. No task below is authorized for implementation until
> the repository owner approves this OpenSpec change.

## 1. Approval and baseline

- [ ] 1.1 Obtain explicit owner acceptance of the corrected M5.0 Dockerized development environment specification (including the phase-map exception), with D1–D6 recorded as approved decisions; confirm the scope, allowlist, JWKS exception, Keycloak migration/Admin REST, image provenance, test-only E2E boundary, credentials and observability; record the acceptance in the change evidence
- [ ] 1.2 Verify baseline branch `master`, HEAD `ffdd73c7f9b24576e98b9998e9354d9ae269b642`, clean working tree, no active change and no External resource changes; record the baseline
- [ ] 1.3 Record the existing PostgreSQL/RabbitMQ/Keycloak volumes, ports, service DNS names and current host workflow; verify no naming, port, volume or network-subnet collision with unrelated local resources

## 2. Images and build context

- [x] 2.1 Add a root `.dockerignore` excluding `.git`, `node_modules`, build/test artifacts, `.env*`, `.npmrc`, `.opencode`/`.agents`, keys and logs while retaining `config/`, `docs/schemas/` and workspace manifests
- [x] 2.2 Add `apps/api/Dockerfile` with an exact Node 24 patch-tagged, digest-pinned Debian slim base (no major-only/floating tag), Corepack/pnpm from the workspace pin, frozen-lockfile install, Prisma generation, and a `dev` target only; include `prisma.config.ts`, `prisma/schema.prisma`, migrations and the approved dev commands for API/consumer/init; verify image build and that no secret is baked in; do not add a production target
- [x] 2.3 Add `apps/console/Dockerfile` with the same Node/pnpm base and a development target that runs Vite; verify image build and HMR prerequisites
- [x] 2.4 Verify Prisma client generation at image build uses a non-secret placeholder datasource, succeeds with the locked Prisma version, and that no placeholder or secret leaks into runtime
- [x] 2.5 Verify the development image can run the approved API watch command, consumer watch command, migrations, role bootstrap and broker bootstrap; confirm M5 has no production image target or production deployment task
- [ ] 2.6 Pin every external Compose/base image to an exact tag plus verified immutable digest after registry verification; record manifest evidence and do not invent digests; report unavailable verification as unresolved
- [x] 2.7 Use deterministic project-owned tags for locally built API/console images (for example `audit-api-dev:<12-char-git-sha>` and `audit-console-dev:<12-char-git-sha>`); record the actual image references, base-image digests and build provenance in acceptance evidence

## 3. Compose topology and isolation

- [x] 3.1 Extend the existing `audit-infra` Compose project with `api`, `consumer`, `console`, `prometheus` and `grafana` services on the existing `audit-net` network; verify all published ports bind `127.0.0.1`
- [ ] 3.2 Add `audit-infra_keycloak-data` at `/opt/keycloak/data` with the approved D1 quiesce/backup/checksum/restore/recreate migration, plus Prometheus/Grafana volumes; verify existing PostgreSQL/RabbitMQ volume names are preserved
- [ ] 3.3 Add service names, container names, healthchecks, restart policies, logs and dependency metadata; verify no host networking, privileged mode, External resource, port collision or audit/External subnet overlap
- [x] 3.4 Add the explicit Compose internal URL overrides (postgres/rabbitmq/keycloak service hosts) and API/consumer/console bind-host/proxy configuration while retaining host loopback defaults; verify host fallback and Compose overrides
- [ ] 3.5 Verify `docker compose config` resolves the complete topology and add a preflight guard with negative fixtures for host networking, privileged mode, floating tags, missing external digests, unrecorded local tags, External references, non-loopback published ports and audit/External subnet overlap; run the guard in acceptance/CI
- [ ] 3.6 Execute the approved D1 Keycloak migration: quiesce, record source checksums, back up/copy and checksum the backup, restore and verify source→backup→restore three-way checksums, recreate, and verify realm/all existing application clients/users/roles/protocol mappers/redirect URIs with a retained rollback copy; on post-recreate failure restore/re-verify the rollback copy and report; if backup, checksum or restore verification fails, stop without destructive/replacement operations; do not claim persistence before this evidence exists

## 4. Development-only Compose endpoint allowlist

- [ ] 4.1 Implement a code-defined allowlist for exactly `postgres:5432/audit_logs` (with only `schema=public`), `rabbitmq:5672/` (default vhost `/`) and the `keycloak:8080` JWKS path, gated by `NODE_ENV=development`, `AUDIT_READ_SCOPE=global` and `AUDIT_SYNTHETIC_DATA_ONLY=true`
- [ ] 4.2 Implement raw-plus-parsed canonical URL validation: inspect the raw string and the parsed `URL`; reject fragments, empty query delimiters, unexpected userinfo, percent-encoded usernames, host casing/trailing dots/IP/IPv6, a database path other than exactly `/audit_logs`, an AMQP vhost other than the default `/`, every query parameter except exactly one database `schema=public` (including `host`, `port`, `user`, `password`, `hostaddr`, `dbname`, `options`, `sslmode`, `application_name`, duplicate/encoded variants), encoded/doubled/dot-segment/traversal-like JWKS paths, alternate schemes/ports/paths and wildcard endpoints; reject when raw and parsed canonical forms disagree; AMQP/JWKS allow no query; when any gate is absent the allowlist does not apply (do not claim a new loopback assertion)
- [ ] 4.3 Prove production remains fail-closed with Compose-style endpoints and that no production security check, placeholder guard or synthetic-data requirement is weakened
- [ ] 4.4 Add the full positive/negative test matrix in raw and parsed form: exact endpoints including `/audit_logs` and default vhost `/`, wrong database/vhost, default ports, query overrides, fragments, empty query delimiters, duplicate query parameters, encoded query names/values, percent-encoded usernames, userinfo/username mismatch, case/trailing dot/IP/IPv6, encoded/doubled/dot-segment/traversal-like JWKS paths, raw-vs-parsed disagreement, `NODE_ENV=test`, missing gates and production; verify the allowlist is not configurable through environment variables

## 5. Keycloak and JWKS

- [x] 5.1 Keep `KC_HOSTNAME` and browser-facing issuer at `http://127.0.0.1:8180`; keep exact console redirect, web-origin and post-logout values
- [x] 5.2 Make `KEYCLOAK_JWKS_URI=http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs` mandatory in Compose via `${KEYCLOAK_JWKS_URI:?}` or a startup assertion; add a missing-value negative test, exact issuer validation, no discovery fallback inside the API container, raw-plus-parsed JWKS path validation, and the exact development-gated HTTP secure-URL exception with positive/negative tests
- [x] 5.3 Implement the approved D2 idempotent one-shot Keycloak Admin REST path for the existing `audit-console` client: use only dedicated `KEYCLOAK_CONFIG_ADMIN_USERNAME`/`KEYCLOAK_CONFIG_ADMIN_PASSWORD` in the `audit-dev` realm with the narrow `manage-clients` role (never master `KC_BOOTSTRAP_ADMIN_*`, master realm or `realm-admin`), document preconditions, match the complete client fixture (enabled=true, bearerOnly=false, implicitFlowEnabled=false, serviceAccountsEnabled=false, protocol=openid-connect, default scopes profile/roles/basic/web-origins/acr, optional scopes address/phone, no offline_access) plus exact redirect/web-origin/post-logout/PKCE/mapper changes, preserve mapper IDs, verify post-state and a no-op second run, and on failure leave the prior state intact/restorable without deleting or recreating the client; pass credentials via environment/stdin/Authorization header only, never argv/URL/logs; do not use the host `docker exec` script as an alternate path; cover fresh import and existing-realm cases
- [ ] 5.4 Verify login, 200, 401 and 403 with a real Keycloak-issued token against the Compose stack; verify exact issuer/audience/role behavior; do not claim `azp` client binding unless added and approved; verify no token value is logged or persisted in browser storage

## 6. Startup, initialization and health

- [ ] 6.1 Add one-shot `db-bootstrap`, `migrate`, `broker-bootstrap` and the D2 Keycloak Admin REST configuration service with operator-only environment (including the dedicated `KEYCLOAK_CONFIG_ADMIN_*` credential) and completion-based dependencies; make both API and consumer depend on `migrate` completion, and gate only the console (not the API) on the `audit-console` client configuration
- [ ] 6.2 Verify fresh initialization order: PostgreSQL roles -> migrations -> broker topology -> API and consumer (consumer only after migrations); verify a second run is idempotent and non-destructive
- [ ] 6.3 Verify failed initialization blocks dependent application services and reports a sanitized failure in logs
- [ ] 6.4 Add API `HOST` and consumer `CONSUMER_METRICS_HOST` configuration, defaulting to loopback and set to `0.0.0.0` only in Compose; verify published-port reachability and the explicit internal URL table
- [ ] 6.5 Implement `/health/live` and `/health/ready` in a covered `src/` module (scripts/consumer.ts stays a thin wrapper); readiness covers PostgreSQL/startup only (not RabbitMQ or intentional pause); verify liveness, database failure, startup failure, pause readiness, and rejection-budget exhaustion pausing/requeuing without ack/drop/dead-letter
- [ ] 6.6 Verify API `/health/live`/`/health/ready`, console availability and Prometheus/Grafana health dependencies

## 7. Development workflow and HMR

- [x] 7.1 Configure targeted API/console source mounts that preserve image `node_modules` and workspace links; verify no whole-tree mount hides dependencies
- [ ] 7.2 Run API `nest start --watch` with `HOST=0.0.0.0` (do not rely on the non-working `start:dev`/`tsx watch` path); correct or stop documenting the broken alias; verify an API source edit reloads without rebuilding the image
- [ ] 7.3 Run consumer development watch; verify ingestion continues after an edit and metrics/health remain available
- [ ] 7.4 Run Vite with `DEV_SERVER_HOST=0.0.0.0` and `DEV_API_PROXY_TARGET=http://api:3100`; verify browser HMR and same-origin `/v1`/`/health` proxying
- [ ] 7.5 Document Docker Desktop file-watch polling as an optional fallback; verify default Linux HMR without polling

## 8. Observability

- [ ] 8.1 Explicitly enable RabbitMQ `rabbitmq_prometheus` on `15692` via a mounted `enabled_plugins` file or equivalent startup mechanism; add Prometheus scrape configuration for `api:3100/metrics`, `consumer:3101/metrics` and `rabbitmq:15692/metrics`; mount the existing alert rules and validate with `promtool check rules`
- [ ] 8.2 Verify RabbitMQ Prometheus metric names used by the existing alerts and dashboard against the live endpoint; correct documentation or panels where metrics differ
- [ ] 8.3 Provision the Grafana Prometheus datasource and a useful development dashboard backed only by implemented metrics; disable anonymous access, require operator-supplied admin credentials with no `admin/admin` fallback, and verify datasource/dashboard health
- [ ] 8.4 Verify host metrics access is loopback-only, the accepted audit-net internal reachability is documented, no secret/token/payload labels exist and Grafana/Prometheus data volumes persist
- [ ] 8.5 Verify the dashboard and alert scope are development-only and do not claim production monitoring readiness

## 9. Configuration, persistence and documentation

- [x] 9.1 Implement/document the runtime versus operator environment split with `chmod 600`/`umask 077`; add `HOST`, `CONSUMER_METRICS_HOST`, `DEV_SERVER_HOST`, `DEV_API_PROXY_TARGET` and dedicated `KEYCLOAK_CONFIG_ADMIN_USERNAME`/`KEYCLOAK_CONFIG_ADMIN_PASSWORD` to the examples; remove reliance on the legacy combined `.env` layout; document cursor-key generation without printing it; classify synthetic fixtures versus real secrets
- [ ] 9.2 Verify API/consumer receive only runtime values, init services receive only required operator values, the primary console sets `VITE_AUTH_DISABLED=false`, and Postgres/RabbitMQ development defaults remain allowed while cursor/Grafana/Keycloak bootstrap admin/dedicated `KEYCLOAK_CONFIG_ADMIN_*` values fail fast when absent with no bootstrap fallback; remove/override the inline Keycloak admin fallback for Compose; add tests for the exact `RUNTIME_OPERATOR_ONLY_KEYS` removal
- [ ] 9.3 Verify normal stop/down/up preserves PostgreSQL, RabbitMQ, Keycloak (after migration), Prometheus and Grafana data; verify destructive commands are separately approval-gated
- [ ] 9.4 Verify External containers, networks, volumes, ports and databases are unchanged before/after Compose operations; record the before/after inventory
- [ ] 9.5 Update root `README.md` as the primary Docker development guide, plus `infra/README.md`, `docs/development.md` (including the M5.0 phase-map exception and the D5 test-only E2E boundary), `docs/security.md`, `docs/technical-team-review.md` and the decision register (C-16, D6), with all required setup, URL, workflow, HMR, observability, troubleshooting, persistence, destructive-operation and guarded-exception sections; add C-16, record the 2026-12-09 D1–D6 approval and explicitly supersede D-M4-17 in full (both the operator `kcadm` path and the fresh-container/realm alternative), removing the host `kcadm` path from `docs/security.md`; the D6 text states exact endpoints including database/vhost, all dev-only guards (including the code-defined/non-configurable allowlist), why the exception exists, what it does not permit, the shared-network residual and why it is not a production security posture
- [ ] 9.6 Verify the D4 host fallback still works with loopback defaults, is clearly documented as supported for now and not primary, and is not removed or unnecessarily broken; use the working Nest watch command and do not claim a broken `start:dev` path

## 10. Acceptance, reviews and close-out

- [ ] 10.1 Provide executable acceptance evidence for AC-ENV-01 through AC-ENV-12, including AC-ENV-05a/05b/05c and AC-ENV-06a, with Compose config/build/start, image provenance, health, real auth, D2 Admin REST idempotency/rollback, M4 workflows, D5 E2E boundary, ingestion, ack-after-commit, visibility-horizon, HMR, Prometheus/Grafana, D1 Keycloak migration, restart and outage/recovery
- [ ] 10.2 Verify the existing backend 100% coverage gate and console coverage thresholds are unchanged; require 100% per-file statements/lines/functions/branches for new allowlist, bind-host, consumer-health and config code; run typecheck, lint, builds, `pnpm contract`, `pnpm -C apps/api test:integration` (including outage/visibility/rejection and producer-identity forged-`user_id`/no-`impersonator` checks from `broker.integration.spec.ts`) and strict OpenSpec validation
- [ ] 10.3 Add and run the separate explicitly test-only Compose E2E profile (no host webServer, bypass console only in the test-only profile on 5175, test-only rate/rejection overrides) against the real Compose stack, including a real Keycloak token and real explorer/detail/batch data; run it non-concurrently with normal development or with a separate project and no shared volumes; prove with positive and negative tests that the normal console and production configuration cannot enable the bypass and that test-only services are absent from the normal topology; document the boundary for users
- [ ] 10.3a Run the existing M2 integration suites (pause/requeue/backlog, rejection-budget exhaustion, visibility horizon) against the Compose stack; verify PostgreSQL/RabbitMQ outages pause/requeue, Keycloak outages affect auth only, at-least-once delivery, and each `eventId` stored at most once
- [ ] 10.4 Verify no real secret, token, private key or operator credential appears in images, Compose output, logs, URLs, `docker inspect` output or committed files; distinguish labelled synthetic fixtures; record the scan
- [ ] 10.5 Obtain independent read-only QA and security reviews; resolve every finding or document it explicitly; verify networking, allowlist canonicalization, Keycloak/JWKS secure-URL gate, credentials, volumes and External isolation
- [ ] 10.6 Prepare the M5.0 acceptance record and request owner approval; do not stage, commit, push or start implementation before approval
- [ ] 10.7 Verify every requirement/scenario has a corresponding implementation task and that D1–D6 are reflected consistently across all four artifacts; record the traceability matrix and any residual conditions in the change review evidence
