# Design: Dockerize the Development Environment (M5.0)

## Context

The accepted M1–M4 repository runs the infrastructure through
`infra/docker-compose.yml` (project `audit-infra`) and the application on the
host:

- Compose: PostgreSQL `18.7`, RabbitMQ `4.4.1-management`, Keycloak `26.4.7`
  (digest pinned), on `audit-net` (`172.19.0.0/16`), with named PostgreSQL and
  RabbitMQ volumes.
- API: `pnpm -C apps/api exec nest start --watch` in development (the current
  `start:dev`/`tsx watch` path cannot emit the decorator metadata Nest DI
  requires) or `node dist/main.js` after `nest build`; `main.ts` hardcodes
  `127.0.0.1`.
- Consumer: `tsx scripts/consumer.ts`; metrics server hardcodes
  `127.0.0.1:3101`.
- Console: Vite on `127.0.0.1:5174`, proxying `/v1` and `/health` to
  `127.0.0.1:3100`.
- Initialization: host-run `db:bootstrap`, `prisma migrate deploy` and
  `broker:bootstrap`.
- Keycloak: realm fixture imported on first start; existing-realm client
  update is a host `docker exec` script.
- Observability: API `/metrics`, consumer `3101/metrics`, RabbitMQ Prometheus
  plugin on container port `15692`; only alert rules are committed.

This change moves the application, observability and initialization into the
same Compose project while preserving the accepted application behavior and
the host fallback.

## Actors and permissions

- **Developer:** builds/starts the development stack, edits mounted source,
  runs tests, views logs and Grafana. No production credentials.
- **Operator:** provides `.env.operator`, runs bootstrap/migration/Keycloak
  configuration and manages local volumes.
- **Console user:** signs in through Keycloak and has read-only audit access.
- **Reviewer/CI:** read-only checks except isolated test commands.
- **Repository owner:** the only actor who may approve destructive volume,
  database or queue deletion, or production secret handling.

## Goals / Non-Goals

**Goals**

- One documented `docker compose` workflow starts the complete development
  stack.
- API and consumer bind `0.0.0.0` inside containers; all published ports bind
  `127.0.0.1`.
- API/console hot reload and Vite HMR work from bind-mounted source without an
  image rebuild for ordinary source edits.
- A narrowly scoped development-only Compose endpoint allowlist resolves the
  existing loopback policy without weakening production checks.
- Keycloak browser issuer and internal JWKS retrieval are explicit and
  verified with real tokens.
- Prometheus scrapes all three metric sources; Grafana provisions a datasource
  and useful application dashboard; existing alert rules are loaded and
  validated.
- Runtime/operator configuration, persistence and destructive behavior are
  explicit.
- The host workflow remains available as a fallback.

**Non-goals**

- Production deployment, TLS termination, production Keycloak realm/client,
  production Prometheus/Grafana or HSTS production policy.
- Changing canonical event/OpenAPI contracts, database schema or accepted
  M1–M4 behavior.
- HMAC identifier storage (T5), producer-level fault isolation (R-02) or
  post-commit durability (R-03).
- Grafana dashboards for metrics that are not implemented.
- Resetting existing development data or deleting External resources.

## Owner-approved decisions

The following decisions were approved by the repository owner on 2026-12-09
and are fixed for M5.0. They do not authorize implementation; explicit owner
acceptance of this proposal is still required (task 1.1).

- **D1 — Keycloak migration:** verified backup, copy, checksum, restore and
  rollback; preserve the existing realm, clients, users and relevant
  configuration; stop and report if backup, checksum or restore verification
  fails, with no destructive or replacement operation; retain the verified
  rollback copy until realm/client/user integrity checks pass; supersede
  D-M4-17 in full for M5.0 (both the operator `kcadm` path and the
  fresh-container/realm alternative); any future synthetic re-import requires
  separate explicit owner approval.
- **D2 — Existing Keycloak client configuration:** one approved, idempotent,
  one-shot Keycloak Admin REST operation for the required existing
  `audit-console` client configuration, using a dedicated narrow
  `KEYCLOAK_CONFIG_ADMIN_*` realm-management credential (no master/bootstrap
  fallback), with documented preconditions and privileges, full-fixture
  changes, idempotency/verification, failure/rollback and no unnecessary
  client recreation or replacement.
- **D3 — Image provenance:** external base and infrastructure images use exact
  tags and verified immutable digests; no floating tags; locally built
  application images use deterministic project-owned tags; record build
  provenance and relevant base-image digests; acceptance evidence identifies
  the actual images and digests used; do not invent digests, and report
  unavailable registry verification as unresolved.
- **D4 — Host workflow:** Docker Compose is the primary documented workflow;
  the existing host-based workflow remains a supported fallback for now and
  must not be removed or unnecessarily broken.
- **D5 — Compose E2E authentication:** a separate, explicitly test-only
  Compose E2E configuration, isolated from normal Compose development, never
  enabling an authentication bypass in the normal console and never included
  in production configuration; the boundary is documented and proven by
  positive and negative tests.
- **D6 — C-16 security residual:** document the exact development-only Compose
  endpoint exception and its shared-network residual, including the exact
  allowed endpoints (`postgres:5432/audit_logs?schema=public`,
  `rabbitmq:5672/` default vhost `/`, internal JWKS path) and purpose, all
  required development-only guards (including the code-defined,
  non-configurable allowlist), why the exception exists, what it does not
  permit, the remaining shared-network exposure and why this is not a
  production security posture.

The earlier owner-approved constraints remain in force:

1. Docker bridge networking; no `network_mode: host`.
2. API and consumer bind `0.0.0.0` inside containers; published host ports bind
   `127.0.0.1`.
3. A code-defined, development-only Compose endpoint allowlist, requiring
   `NODE_ENV=development`, `AUDIT_READ_SCOPE=global` and
   `AUDIT_SYNTHETIC_DATA_ONLY=true`; exact service endpoints only; arbitrary
   external endpoints rejected; unavailable in production; positive and
   negative security tests.
4. Browser issuer `http://127.0.0.1:8180`; API uses internal Compose networking
   for JWKS; exact issuer validation; actual Keycloak-issued token test.
5. Prometheus and Grafana included; useful dashboard; existing alert rules
   loaded and validated; Grafana `3001`; Prometheus `9090`.
6. Gitignored `.env`/`.env.operator`; runtime versus operator credentials
   separated; no production secrets; never print secrets.
7. Reuse PostgreSQL/RabbitMQ data; preserve named volumes; add
   Prometheus/Grafana volumes; normal lifecycle preserves data; destructive
   operations require separate approval; never touch External resources.
8. Root `README.md` is the primary Docker development guide; update
   `infra/README.md`, `docs/development.md`, `docs/security.md`,
   `docs/technical-team-review.md` and the decision register.

**Approval status:** D1–D6 and the constraints above are fixed. This OpenSpec
proposal and its implementation are not yet accepted; implementation waits for
explicit owner acceptance (task 1.1).

## 1. Compose project and service topology

Continue using the existing `infra/docker-compose.yml` and project name
`audit-infra` so existing network and volumes remain authoritative. Add:

| Service | Image/build | Host port | Role |
|---|---|---|---|
| `postgres` | `postgres:18.7` + verified digest | `127.0.0.1:5433` | Existing database |
| `rabbitmq` | `rabbitmq:4.4.1-management` + verified digest | `127.0.0.1:5672`, `15672` | Existing broker; Prometheus plugin internal `15692` |
| `keycloak` | Keycloak `26.4.7` + verified digest | `127.0.0.1:8180` | Existing auth realm |
| `db-bootstrap` | API dev image | none | One-shot roles (`db:bootstrap`) |
| `migrate` | API dev image | none | One-shot `prisma migrate deploy` |
| `broker-bootstrap` | API dev image | none | One-shot accounts/topology |
| `keycloak-config` | API dev image / Node script | none | Idempotent existing-realm client verification/update |
| `api` | `apps/api/Dockerfile` `dev` | `127.0.0.1:3100` | NestJS watch |
| `consumer` | same API image | `127.0.0.1:3101` | Ingestion + metrics/health |
| `console` | `apps/console/Dockerfile` `dev` | `127.0.0.1:5174` | Vite/HMR |
| `prometheus` | exact Prometheus tag + verified digest | `127.0.0.1:9090` | Scrapes API/consumer/RabbitMQ |
| `grafana` | exact Grafana tag + verified digest | `127.0.0.1:3001` | Datasource/dashboard |

All services attach only to `audit-net`. Long-running services use
`restart: unless-stopped`; one-shot services use `restart: "no"`. No service
uses `network_mode: host`, `pid: host` or privileged mode.

`container_name` values are `audit-*` for operator clarity, matching the
existing `audit-postgres`/`audit-rabbitmq`/`audit-keycloak` pattern. New
volumes are project-prefixed: `audit-infra_keycloak-data`,
`audit-infra_prometheus-data` and `audit-infra_grafana-data`.

Every service has a healthcheck appropriate to its image (PostgreSQL,
RabbitMQ, Keycloak discovery, API liveness/readiness, consumer liveness,
console root, Prometheus readiness, Grafana health). `docker compose up
--wait` is the acceptance command. Compose `restart: unless-stopped` does not
restart a merely-unhealthy container; dependency gates and healthchecks, not
restart loops, control startup. Init services are `restart: "no"`.

## 2. Images, build context and dependencies

The build context is the repository root because the API is a pnpm workspace
package and Prisma paths/config are root-anchored. M5 builds development
images only; it does not add a production API image target, production
containerization or a production deployment path.

**API image (`apps/api/Dockerfile`)**

- Base: exact Node 24 patch-tagged Debian slim image (not Alpine;
  Prisma/OpenSSL is less surprising), recorded with its verified immutable
  digest; no major-only or floating tag.
- Enable Corepack and the repository `packageManager` pnpm version.
- Copy root `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` and all
  workspace package manifests first, then `pnpm install --frozen-lockfile`.
- Copy source, `config/producer-registry.example.json`, `docs/schemas/`,
  `prisma.config.ts`, `prisma/schema.prisma`, the migrations and the workspace
  marker.
- `dev` target: full dependencies, Prisma client generation and the source
  needed by the approved development commands and migration workflow. Compose
  overrides the command for API, consumer and init services.
- The image contains no `.env`, operator credentials, cursor key or other
  secret. Do not add a production `build`/`prod` stage in M5.

**Console image (`apps/console/Dockerfile`)**

- Same Node 24/pnpm base and root workspace install.
- `dev` target installs workspace dependencies and runs Vite. M5 does not
  require a production static-image target; the existing operations-owned
  production build/gateway is out of M5 scope and is not a production
  containerization claim.
- The image contains no real Keycloak secret or `.env`.

**Image provenance (D3)**

- Every external base/infrastructure image (Node base, PostgreSQL, RabbitMQ,
  Keycloak, Prometheus, Grafana and any other registry image) is specified as
  an exact tag plus a verified immutable `@sha256:` digest. Floating tags
  (`latest`, major-only, etc.) are rejected by the preflight.
- Locally built application images use deterministic project-owned tags, for
  example `audit-api-dev:${AUDIT_IMAGE_TAG}` and
  `audit-console-dev:${AUDIT_IMAGE_TAG}`, where the tag is derived from the
  source commit (for example the 12-character Git SHA). No `latest` tag and no
  unrecorded local tag is accepted.
- The acceptance record lists the actual image references used, the resolved
  external digests, the local image tags and the relevant base-image digests.
  Build provenance is recorded with the build command/context.
- Do not invent digests. Registry verification must obtain actual manifest
  evidence before a digest is written into Compose or acceptance evidence. If
  verification is unavailable, record the item as unresolved and do not claim
  AC-ENV-01.

**`.dockerignore`** at the repository root excludes `.git`, `node_modules`,
`**/node_modules`, `dist`, `coverage`, `test-results`, Playwright reports,
`apps/console/e2e/.tmp`, `.env*`, `.npmrc`, `.opencode`/`.agents`, keys, logs
and local artifacts while keeping `config/`, `docs/schemas/`, `openspec/`
(if needed for provenance) and package manifests.

**Dependency installation** uses the committed lockfile only; no floating
versions.

## 3. Development mounts and hot reload

Mount source directories rather than the whole repository so image-provided
`node_modules` and pnpm workspace links are not hidden:

- API: `apps/api/src`, `apps/api/scripts`, `config/`,
  `docs/schemas/event.v1.schema.json` (read-only where possible).
- Console: `apps/console/src`, `apps/console/public`,
  `apps/console/index.html`, `apps/console/vite.config.ts` and its TypeScript
  config files.
- Init services use the image content and do not need source mounts.

Commands:

- API dev: `pnpm -C apps/api exec nest start --watch`, `HOST=0.0.0.0`.
  Correct or stop documenting the non-working `start:dev` alias.
- Consumer dev: `pnpm -C apps/api exec tsx watch scripts/consumer.ts` (or a new
  `consumer:dev` alias), `CONSUMER_METRICS_HOST=0.0.0.0`.
- Console dev: `pnpm -C apps/console dev --host 0.0.0.0` (pnpm 12 forwards the
  extra `--` to Vite, so it must be omitted), with
  `DEV_API_PROXY_TARGET=http://api:3100`.

`apps/console/vite.config.ts` currently obtains environment values through
Vite `loadEnv`; Compose values must be exposed through that mechanism or an
explicit `process.env` read with documented precedence (Compose environment
over a mounted `.env.local` over defaults). Both paths need a test.

Vite HMR uses the browser-facing `127.0.0.1:5174` origin; because the port is
published directly, the default HMR websocket host/port is correct. If a
reverse proxy is later introduced, `server.hmr.clientPort` must be set
explicitly. Optional file-watch polling for Docker Desktop is a documented
fallback, not a default; use `server.watch.usePolling` only if inotify events
are unreliable.

The host fallback retains `HOST=127.0.0.1`, Vite `host: 127.0.0.1` and proxy
`http://127.0.0.1:3100`.

## 4. Development-only Compose endpoint allowlist

Current behavior: `assertAuditReadAccessPolicy` requires loopback database,
issuer, explicit JWKS and broker URLs **only when**
`AUDIT_READ_SCOPE=global`. A non-global scope returns before the loopback
checks; the design must not claim that a missing global gate invokes them.

Design:

Add a code-defined allowlist (no user-configurable wildcard) that is consulted
only when **all** of these are true:

- `NODE_ENV === 'development'` (not `test`, not `production`)
- `AUDIT_READ_SCOPE === 'global'`
- `AUDIT_SYNTHETIC_DATA_ONLY === true`

Allowed exact endpoints:

| Purpose | Scheme | Host | Port | User/constraint |
|---|---|---|---|---|
| Runtime database | `postgresql:`/`postgres:` | `postgres` | `5432` (explicit or default) | path exactly `/audit_logs`; user exactly `audit_app`; only exactly one query parameter, `schema=public` |
| Runtime AMQP | `amqp:` | `rabbitmq` | `5672` (explicit or default) | default vhost `/` only (empty or `/` path); user exactly `audit-consumer-dev`; no query/fragment |
| Internal JWKS | `http:` | `keycloak` | `8080` | path exactly `/realms/audit-dev/protocol/openid-connect/certs`; no query/fragment/userinfo |

The browser issuer remains `KEYCLOAK_ISSUER_URL=http://127.0.0.1:8180/realms/audit-dev`
and continues to pass the existing loopback check. The allowlist does not
permit arbitrary hosts, ports, schemes, userinfo or JWKS paths, and does not
apply to `KEYCLOAK_ISSUER_URL`.

Canonical URL validation before endpoint matching:

- Validate **both** representations: the raw URL string and the parsed `URL`
  object/normalized components. Do not rely on `URL` alone, because parsing can
  normalize or hide distinctions in the original input.
- Raw checks reject, before or in addition to parsing:
  - fragments (`#...`) on every endpoint;
  - empty query delimiters (a bare `?`, trailing `?`, `?&`, or an empty
    parameter name/value that is not the exact database `schema=public`);
  - percent-encoded or otherwise non-canonical query parameter names or values
    (for example encoded `host`, `schema` or `public`);
  - duplicate query parameters, including duplicate `schema`;
  - percent-encoded usernames (the expected runtime usernames must appear in
    their canonical literal form);
  - host casing and trailing-dot variants, IP literals, IPv6 forms and
    percent-encoded host characters;
  - encoded, doubled, dot-segment or traversal-like JWKS path components
    (`%2e`, `%2f`, `%5c`, `//`, `./`, `../`) and path normalization artifacts;
  - any unexpected userinfo, and any username other than the exact expected
    runtime username.
- Parsed checks then require the normalized scheme, hostname, port, path,
  username, query and (for AMQP) vhost to match the exact allowlist. An omitted
  scheme-default port is accepted only for the database (5432) and AMQP (5672)
  endpoints; the internal JWKS 8080 port must be explicit. The database path
  must be exactly `/audit_logs`; AMQP must use the default vhost `/` (empty or
  `/` path only), and any other database or vhost is rejected. The parsed JWKS
  path must equal the approved path exactly.
- If raw and parsed canonical forms disagree, or the representation is
  ambiguous, reject it. Never normalize an ambiguous or non-canonical input
  into an allowed endpoint.
- Reject **all** query parameters except exactly one database `schema=public`.
  This includes `host`, `port`, `user`, `password`, `hostaddr`, `dbname`,
  `options`, `sslmode`, `application_name`, duplicate `schema`,
  encoded/duplicated variants and every unknown parameter; AMQP and JWKS allow
  no query at all. A non-`audit_logs` database, a named/non-default AMQP vhost
  or any extra path segment is rejected.
- Enforce the expected runtime usernames (`audit_app`, `audit-consumer-dev`)
  in addition to the existing identity checks; the JWKS URL has no userinfo.

If any gate is false, the allowlist does not apply. Non-global development
configuration keeps its existing behavior (it does **not** gain a new blanket
loopback assertion); the Compose stack must set all three gates and missing
gates make the stack fail M5 acceptance. Production reaches
`assertM3ProductionGuards` and fails closed; the allowlist is unavailable in
production. Required tests:

- positive: all three gates + exact canonical endpoints accepted;
- negative, raw and parsed: wrong host, port, scheme, database (`/audit_logs`
  only), AMQP vhost (`/` only), JWKS path, userinfo, fragment, query override
  (`host`, `port`, `user`, `password`, `hostaddr`, `dbname`, `options`,
  `sslmode`, `application_name`), default-port variants, case/trailing
  dot/IP/IPv6, encoded query names/values, duplicate query parameters, empty
  query delimiters, percent-encoded usernames, encoded JWKS paths, path
  normalization/traversal-like representations, `NODE_ENV=test`, missing
  synthetic-data gate, missing global scope and production mode;
- JWKS client secure-URL gate: exact internal HTTP endpoint accepted only
  under the same gates; arbitrary HTTP/non-loopback URLs, redirects, encoded
  paths and traversal-like paths still rejected;
- regression: production/dev placeholder guards unchanged.

No new allowlist toggle is added; the allowlist is code-defined and cannot be
widened by configuration. This is deliberate: the three existing gates plus
exact canonical endpoint matching keep the exception narrow.

## 5. Bind hosts and health seams

New configuration seams (introduced by this change, with validation/tests):

- API `HOST`: default `127.0.0.1` for host development; Compose sets
  `0.0.0.0`. `main.ts` uses it for `app.listen`.
- Consumer `CONSUMER_METRICS_HOST`: default `127.0.0.1`; Compose sets
  `0.0.0.0`.
- Console `DEV_SERVER_HOST`: default `127.0.0.1`; Compose sets `0.0.0.0`.
- Console `DEV_API_PROXY_TARGET`: default `http://127.0.0.1:3100`; Compose sets
  `http://api:3100`.

Consumer health:

- Implement `/health/live` (process alive) and `/health/ready` (database
  reachable and consumer initialized) in a covered `src/` module with unit
  tests; keep `scripts/consumer.ts` a thin HTTP wrapper so the new behavior is
  inside the mandatory 100% per-file backend coverage gate.
- `/health/ready` is 200 only when PostgreSQL is reachable and the consumer is
  initialized; it returns 503 for that database/startup failure. RabbitMQ
  connectivity does not gate readiness (the consumer pauses/reconnects), and an
  intentional pause/backpressure remains ready and is visible through
  `audit_ingest_paused`, avoiding a restart loop. This is the decided behavior;
  no `/metrics` fallback is part of the acceptance contract.
- Compose healthcheck uses `/health/live`; Prometheus continues to scrape
  `/metrics`.

API health remains `/health/live` and `/health/ready` (PostgreSQL only). The
migration service completion, not API readiness, gates schema availability.
Keycloak/broker outages are observable through auth failures/metrics and are
not API readiness dependencies.

## 6. Initialization and ordering

One-shot services:

- `db-bootstrap`: after PostgreSQL healthy; uses operator
  `DATABASE_BOOTSTRAP_URL`/`DATABASE_MIGRATION_URL` plus runtime
  `DATABASE_URL` and `INGEST_TRANSACTION_TIMEOUT_MS`; runs the existing
  idempotent `db:bootstrap`.
- `migrate`: after `db-bootstrap` completed successfully; runs the existing
  `prisma migrate deploy` with `DATABASE_MIGRATION_URL`; never uses the runtime
  role.
- `broker-bootstrap`: after RabbitMQ healthy; uses operator
  `RABBITMQ_DEFAULT_*`, `AMQP_BOOTSTRAP_URL`, `RABBITMQ_MANAGEMENT_URL`,
  `AMQP_PRODUCER_URL` and runtime `AMQP_CONSUMER_URL`; runs the existing
  idempotent broker bootstrap.
- `keycloak-config`: after Keycloak healthy. Fresh volumes import the realm
  fixture through `--import-realm`. For an existing realm, use the approved
  idempotent, one-shot Keycloak Admin REST operation described below (D2); it
  reuses the single realm fixture, preserves mapper IDs and never prints
  credentials. The existing host `docker exec` apply script is out of M5.0
  scope and must not be documented as an approved alternate configuration
  path.

Ordering:

```
postgres healthy -> db-bootstrap -> migrate -> api AND consumer
rabbitmq healthy -> broker-bootstrap -> consumer
api starts independently of Keycloak health and retrieves JWKS lazily on the
first authenticated request
keycloak healthy -> keycloak-config -> console
prometheus starts independently of API/consumer health (after RabbitMQ is
started or with no target-health gate) -> grafana
```

`depends_on` uses `service_healthy` and `service_completed_successfully`.
Failed initialization blocks dependants; it never triggers an automatic
destructive reset. A compose preflight check (task 3.5) fails on host
networking, privileged mode, floating tags, External references, non-loopback
published ports or audit/External subnet overlap; `docker compose config` alone
does not reject all of these. The preflight has a fixture/negative test for
every rejection class and runs in acceptance/CI.

**Compose internal endpoint overrides (explicit, not inherited from host
examples):**

| Consumer | Variable | Compose value |
|---|---|---|
| API/consumer | `DATABASE_URL` | `postgresql://audit_app:<secret>@postgres:5432/audit_logs?schema=public` |
| API/consumer | `AMQP_CONSUMER_URL` | `amqp://audit-consumer-dev:<secret>@rabbitmq:5672/` |
| API | `KEYCLOAK_ISSUER_URL` | `http://127.0.0.1:8180/realms/audit-dev` (browser issuer) |
| API | `KEYCLOAK_JWKS_URI` | `http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs` |
| `db-bootstrap`/`migrate` | `DATABASE_BOOTSTRAP_URL` / `DATABASE_MIGRATION_URL` | `postgresql://<operator-user>:<secret>@postgres:5432/audit_logs` |
| `broker-bootstrap` | `AMQP_BOOTSTRAP_URL` / `AMQP_PRODUCER_URL` | `amqp://<operator-user>:<secret>@rabbitmq:5672/` |
| `broker-bootstrap` | `RABBITMQ_MANAGEMENT_URL` | `http://rabbitmq:15672` |
| `keycloak-config` | Admin API base | `http://keycloak:8080` |
| Console | `DEV_API_PROXY_TARGET` | `http://api:3100` |

Host-mode examples remain `127.0.0.1:5433`/`127.0.0.1:5672` etc.; Compose must
set the internal forms explicitly and must not reuse the loopback host URLs in
containers. Acceptance verifies each service resolves its dependencies.

**D2 — Keycloak Admin REST client configuration**

- **Preconditions and privileges:** Keycloak is healthy; the one-shot receives
  dedicated `KEYCLOAK_CONFIG_ADMIN_USERNAME`/`KEYCLOAK_CONFIG_ADMIN_PASSWORD`
  through the operator environment or stdin only. The user is in the
  `audit-dev` realm with the narrow realm-management `manage-clients` role; the
  master `KC_BOOTSTRAP_ADMIN_*` credentials, the master realm and the broad
  `realm-admin` role must not be used. If either variable is missing or
  invalid, the one-shot fails closed with no bootstrap fallback. The Admin REST
  endpoint is reachable over the internal network.
- **Exact intended changes:** ensure the existing `audit-console` client
  matches the complete client definition in
  `infra/keycloak/audit-dev-realm.json`: `enabled=true`,
  `bearerOnly=false`, `implicitFlowEnabled=false`,
  `serviceAccountsEnabled=false`, `protocol=openid-connect`, public client,
  standard flow enabled, direct access grants disabled; default scopes
  `profile`, `roles`, `basic`, `web-origins`, `acr`; optional scopes `address`,
  `phone`; no `offline_access` in either scope set; redirect URIs
  `http://127.0.0.1:5174/auth/callback` and
  `http://127.0.0.1:5174/silent-check-sso.html`; web origin
  `http://127.0.0.1:5174`; PKCE `S256`; post-logout redirect
  `http://127.0.0.1:5174/`; and the `audit-service-audience`
  `oidc-audience-mapper` with access-token claim enabled, id-token/userinfo
  claims disabled and the existing mapper ID preserved. Update in place; do not
  recreate or replace an existing client and do not change unrelated clients
  or realm settings.
- **Idempotency and verification:** read the current state, apply only the
  documented delta, then read back and verify the client, mapper IDs,
  redirect/web-origin/post-logout values and required role/audience
  configuration. A second run must make no changes and exit successfully.
- **Failure and rollback:** on missing/invalid credentials, insufficient
  privileges, validation failure or a partial write, stop with a sanitized
  non-zero error, block dependent console startup, leave the prior client
  state intact or restore it from the recorded pre-change snapshot, and never
  delete or recreate the client as a recovery shortcut.

## 7. Keycloak issuer and JWKS

- Keycloak `KC_HOSTNAME` remains `http://127.0.0.1:8180`; browser discovery and
  tokens use `http://127.0.0.1:8180/realms/audit-dev` as `iss`.
- API `KEYCLOAK_ISSUER_URL` remains exactly that host issuer.
- API `KEYCLOAK_JWKS_URI` is mandatory in Compose and set to
  `http://keycloak:8080/realms/audit-dev/protocol/openid-connect/certs`.
  Compose must use an explicit required-variable form (for example
  `${KEYCLOAK_JWKS_URI:?}`) or a startup assertion so a missing value fails
  fast; otherwise the client would fall back to discovery against
  `127.0.0.1:8180` **inside the API container** and fail or reach the wrong
  service. A missing-value negative test is required.
- The existing JWKS client currently permits plain HTTP only for loopback
  hosts. This design adds a matching exact, development-gated HTTP exception in
  the client's secure-URL gate for that exact internal JWKS URL/path. It uses
  the same three gates as the endpoint allowlist, rejects redirects, keeps the
  existing timeout/cache behavior and adds positive/negative tests. Arbitrary
  HTTP or non-loopback JWKS URLs remain rejected. HTTPS is not required for
  this isolated development path.
- The allowlist permits only that exact internal JWKS endpoint under the
  development gates. The JWKS secure-URL gate applies the same raw-plus-parsed
  exact path/host/port check before accepting the HTTP exception. Issuer
  validation remains exact; the browser issuer is not changed.
- Acceptance uses a real Keycloak login and a real access token. Wrong issuer,
  wrong audience or wrong realm must fail; the current verifier validates
  issuer/audience and realm roles, not `azp` client identity. Do not claim a
  wrong client is rejected unless an `azp` check is added in a separately
  approved change.
- Residual risk: the shared development bridge network means a compromised
  sibling container or DNS spoofing could impersonate `keycloak` and serve a
  signing key set. This is a development-only synthetic-data risk; it is not a
  production pattern. Implementation should evaluate a dedicated
  API↔Keycloak network or development HTTPS as a hardening option, and must
  document the residual rather than claim network-trust isolation.

## 8. Observability

**Prometheus**

- Add a config file (e.g. `infra/prometheus/prometheus.yml`) with scrape jobs
  for `api:3100/metrics`, `consumer:3101/metrics` and
  `rabbitmq:15692/metrics`.
- Mount the existing `infra/prometheus/audit-alerts.yml` as the rule file; run
  `promtool check rules` in the acceptance path.
- Prometheus host port `127.0.0.1:9090`; data volume
  `audit-infra_prometheus-data`.
- The repository currently enables no RabbitMQ plugin explicitly and has no
  Prometheus plugin configuration. Add an idempotent, explicit
  `rabbitmq_prometheus` enablement mechanism (for example a mounted
  `/etc/rabbitmq/enabled_plugins` containing `[rabbitmq_management,rabbitmq_prometheus].`
  or an equivalent startup command) and verify port `15692` and the alert
  metric names against the live endpoint before dashboard panels depend on it.
  Do not rely on a particular image's running state.

**Grafana**

- Provision a Prometheus datasource at `http://prometheus:9090`.
- Provision a useful development dashboard with panels backed by implemented
  metrics: ingestion results/rejections, pause/dependency/outage, rejection
  budget, query requests/latency/auth failures, process uptime and RabbitMQ
  queue readiness/unacked/depth.
- Do not panel the unimplemented `audit_batches_incomplete`/
  `audit_batches_integrity_error` gauges documented in `docs/messaging.md`
  unless implementation adds them; correct the documentation separately if
  needed.
- Grafana host port `127.0.0.1:3001`, data volume
  `audit-infra_grafana-data`. Disable anonymous access and require
  `GF_SECURITY_ADMIN_PASSWORD` from the operator env with no `admin/admin`
  fallback; fail fast if it is missing. Grafana admin credentials are
  development-only, never committed and never logged.
- Alert rules are loaded by Prometheus, not Grafana; dashboards are
  provisioning-only, not a production monitoring claim. ADR-0010 defers
  production dashboards/alerts to operations; this development dashboard does
  not change that ADR or claim production monitoring.
- `/metrics` is reachable by every service on `audit-net` once the API/consumer
  bind `0.0.0.0`; host access remains loopback-only. This is an accepted
  development-network exposure, not a production monitoring-network claim.
  A dedicated monitoring network is an optional hardening decision.

## 9. Configuration and secret separation

- `.env`: runtime API/consumer values only (`NODE_ENV`, `PORT`, `DATABASE_URL`
  as `audit_app`, `AMQP_CONSUMER_URL` as `audit-consumer-dev`, cursor settings,
  Keycloak issuer/JWKS, limits, paths).
- `.env.operator`: Compose bootstrap, database bootstrap/migration, RabbitMQ
  admin, broker bootstrap/producer, Keycloak bootstrap administrator, the
  dedicated D2 `KEYCLOAK_CONFIG_ADMIN_*` narrow administrator and Grafana
  admin credentials only. Grafana admin, Keycloak bootstrap admin, the D2
  narrow administrator and the cursor key are mandatory with no fallback;
  PostgreSQL/RabbitMQ inline development defaults remain permitted for the
  isolated local stack unless `.env.operator` overrides them.
- Console uses its own gitignored Vite env/`.env.local`; no secrets. The Compose
  console explicitly sets `VITE_AUTH_DISABLED=false` so real Keycloak
  authentication is exercised.
- Compose init services may load both files; API/consumer must receive only the
  runtime file. API runtime validation does not declare/read operator keys; it
  also removes the exact `RUNTIME_OPERATOR_ONLY_KEYS` list (`POSTGRES_*`,
  `RABBITMQ_DEFAULT_*`, bootstrap/migration/producer/Keycloak bootstrap and
  `KEYCLOAK_CONFIG_ADMIN_*` keys) from the process environment as defense in
  depth. Operator values must not be
  passed to runtime services.
- Create `.env`/`.env.operator` with restrictive permissions (`chmod 600` or
  `umask 077`) and never paste their contents. Compose operators must also
  treat `docker inspect` and container `/proc/1/environ` as secret-bearing.
- `AUDIT_CURSOR_HMAC_KEY` is required by API/consumer. The example stays empty;
  setup generates at least 32 random bytes into the gitignored `.env` without
  printing them. `AUDIT_CURSOR_ACTIVE_KEY_ID` is required. This is cursor
  signing (C-15), not the T5 identifier-HMAC scheme; T5 remains unimplemented.
- Classify committed synthetic development fixtures (realm users/client IDs,
  default local passwords) as labelled fixtures, not real secrets. Real
  operator/admin passwords must be supplied through the environment and have
  no fallback for the Compose stack.
- The Keycloak existing-realm Admin REST one-shot receives credentials through
  environment variables or stdin and an `Authorization` header only; never
  argv, URL userinfo, query strings, logs or error messages.
- Set `AUDIT_READ_SCOPE=global` and `AUDIT_SYNTHETIC_DATA_ONLY=true` for the
  development stack; the allowlist depends on both.
- `.dockerignore` is aligned with task 2.1: `.git`, `node_modules`,
  build/test artifacts, `.env*`, `.npmrc` (potential registry token),
  `.opencode`/`.agents`, keys and logs; images and build args contain no
  secrets.
- `docker compose config` may render secrets; never commit or paste its output.
- Remove/ignore the legacy `apps/api/.env` and unused `AMQP_URL`,
  `ACTOR_IDENTIFIER_HMAC_KEY`, `LOG_LEVEL`, `METRICS_ENABLED` assumptions in
  docs; they are not runtime configuration.
- The current untracked root `.env` combines operator/runtime values and lacks
  the cursor/scope keys; setup must recreate the documented split.

## 10. Persistence, reset and documented lifecycle

- Reuse existing `audit-infra_audit-postgres-data` and
  `audit-infra_audit-rabbitmq-data`; do not rename/delete.
- Keycloak currently has **no named volume** and stores realm state in the
  container writable layer. Add `audit-infra_keycloak-data` mounted at
  `/opt/keycloak/data` definitively. The approved D1 migration procedure is:

  1. stop/quiesce Keycloak and record the running container and image;
  2. record checksums of the source data directory, then back up/copy it
     (including realm state) and checksum the backup; verify source and backup
     match before proceeding;
  3. restore/copy into the new named volume and verify the
     source → backup → restore checksums match three ways;
  4. recreate the container with the new volume;
  5. verify the existing realm (`audit-dev`), all existing application
     clients (including `audit-console` and `audit-service`), users, roles,
     protocol mappers, redirect URIs and relevant configuration;
  6. retain the verified rollback copy until these integrity checks pass;
  7. if post-recreate verification fails, stop, restore the rollback copy into
     the volume, recreate and re-verify, and report the outcome; do not delete
     the rollback copy or run destructive cleanup until resolved.

  If backup, checksum or restore verification fails, stop and report the
  failure; do not proceed with destructive or replacement operations. AC-ENV-09
  is not claimed until this migration is verified. D-M4-17 is superseded in
  full for M5.0 (both the operator `kcadm` path and the fresh-container/realm
  alternative) and must be marked superseded in the decision register; the host
  `kcadm` path must also be removed from `docs/security.md` by task 9.5. Any
  future synthetic re-import requires separate explicit owner approval.
- Add `audit-infra_prometheus-data` and `audit-infra_grafana-data`.
- `docker compose stop/down` without `-v` preserves named volumes; `up` keeps
  stored data.
- Destructive operations require separate explicit owner approval:
  `down -v`, volume deletion/prune, database/schema drop, `prisma migrate
  reset`, queue/exchange/user deletion, `rabbitmqctl reset`, Keycloak realm
  deletion and equivalent cleanup.
- Never run destructive commands against External resources.

## 11. Host fallback and documentation

- Defaults keep the host workflow working unchanged: API `HOST=127.0.0.1`,
  consumer metrics `127.0.0.1:3101`, Vite host `127.0.0.1`, proxy
  `127.0.0.1:3100`, host `.env` URLs loopback.
- Docker Compose becomes the primary workflow in `README.md`; host commands
  remain in `docs/development.md` as a fallback.
- Update `README.md`, `infra/README.md`, `docs/development.md`,
  `docs/security.md`, `docs/technical-team-review.md` and the decision register
  (C-16, approved as D6; the register update must add C-16, record the
  2026-12-09 D1–D6 approval and explicitly supersede D-M4-17 in full, including
  the operator `kcadm` path and the fresh-container/realm alternative, and
  remove the host `kcadm` path from `docs/security.md`) with prerequisites,
  env setup, secret generation,
  startup, URLs, synthetic login, event ingestion/exploration, Grafana, logs,
  health, troubleshooting, HMR, migrations, bootstrap, shutdown, persistence,
  destructive warnings and the guarded Compose exception/residual risk.
- **D6 documentation content:** the exception documentation must state the
  exact allowed endpoints (`postgres:5432/audit_logs?schema=public`,
  `rabbitmq:5672/` with default vhost `/`, and the internal Keycloak JWKS
  `keycloak:8080` path) and each purpose; all required development-only guards
  (`NODE_ENV=development`, `AUDIT_READ_SCOPE=global`,
  `AUDIT_SYNTHETIC_DATA_ONLY=true`, exact canonical raw/parsed URL matching,
  code-defined/non-configurable allowlist, production fail-closed); why the
  exception exists (shared bridge DNS and the loopback-only development
  policy); what it does not permit (arbitrary hosts, ports, schemes, query
  overrides, userinfo, fragments, other databases/vhosts or production use);
  the remaining shared-network exposure (sibling-container or DNS spoofing of
  the database/broker/JWKS names on `audit-net`); and why this is not a
  production security posture (synthetic data only, no production secrets, no
  network trust or production authorization claim).
- Update cross-references and remove the stale “M1 only” status from the root
  README. Record the M5.0 scope exception in the development phase map, similar
  to the existing M3 exception note.

## 12. Acceptance criteria

Executable implementation acceptance:

- `AC-ENV-01` Compose config validates; every external image uses an exact tag
  and verified immutable digest; locally built application images use
  deterministic project-owned tags with no floating tag; acceptance evidence
  records the actual image references/digests and build provenance; no host
  networking, privileged mode, External resource or audit/External subnet overlap.
- `AC-ENV-02` API and console development images build from the root context;
  all required containers start and become healthy with `docker compose up
  --wait`; no production API image target or production deployment is added.
- `AC-ENV-03` PostgreSQL roles exist, all Prisma migrations apply, and RabbitMQ
  accounts/topology are provisioned idempotently.
- `AC-ENV-04` API `3100`, console `5174`, Keycloak `8180`, Prometheus `9090` and
  Grafana `3001` are reachable on loopback; all published ports are
  `127.0.0.1`.
- `AC-ENV-05` Real Keycloak login, 401/403 behavior, exact issuer/JWKS
  validation and the mandatory internal `KEYCLOAK_JWKS_URI` work with an actual
  token; the raw and parsed JWKS URL forms are both validated; a missing
  internal JWKS setting does not fall back to discovery.
- `AC-ENV-05a` The exact internal HTTP JWKS exception accepts only the approved
  endpoint under all three gates; arbitrary HTTP/non-loopback JWKS URLs,
  redirects, encoded paths and traversal-like paths remain rejected in
  production mode as well.
- `AC-ENV-05b` The existing `audit-console` client is configured by the
  approved idempotent Admin REST one-shot: dedicated narrow
  realm-management credential, full fixture state including scopes/no
  `offline_access`, exact documented changes, a second run is a no-op,
  post-state is verified and a failure preserves or restores the prior client
  state without recreating the client.
- `AC-ENV-05c` The allowlist accepts only
  `postgres:5432/audit_logs?schema=public` and `rabbitmq:5672/` (default vhost
  `/`) with the exact usernames, and rejects every other database, path,
  vhost, query, encoding or raw/parsed mismatch.
- `AC-ENV-06` M4 explorer, detail and batch workflows pass against the Compose
  stack; synthetic event ingestion persists and is queryable.
- `AC-ENV-06a` The Compose E2E harness uses a separate, explicitly test-only
  configuration that is not run concurrently with normal development (or uses
  a separate project without shared volumes); the primary console never
  enables the authentication bypass; production configuration does not include
  it; positive and negative boundary tests pass; the boundary is documented for
  users.
- `AC-ENV-07` an API source edit reloads through `nest start --watch`; a console source
  edit is reflected through Vite HMR; `/v1` and `/health` proxy same-origin.
- `AC-ENV-08` Prometheus reports API, consumer and RabbitMQ targets up after
  explicit RabbitMQ Prometheus plugin enablement; Grafana has anonymous access
  disabled, requires operator-supplied admin credentials, its datasource is
  healthy and the provisioned dashboard loads; alert rules pass
  `promtool check rules`.
- `AC-ENV-09` the approved D1 Keycloak migration is verified by quiescing,
  backup/copy with checksums, restore, recreate and checking the existing
  realm, clients, users, roles, protocol mappers and relevant configuration,
  with the rollback copy retained until those checks pass; a failed
  post-recreate check restores and re-verifies the rollback copy, or stops and
  reports without destructive or replacement operations; if backup, checksum
  or restore verification fails, implementation stops and reports without
  destructive or replacement operations. A normal `stop`/`down`/`up` retains
  PostgreSQL, RabbitMQ, Keycloak, Prometheus and Grafana data; no destructive
  command is executed. This criterion is not claimed before migration.
- `AC-ENV-10` PostgreSQL/RabbitMQ outage and recovery preserve data, expose
  failure, and the consumer pauses/requeues without acking, dropping or
  dead-lettering the backlog. Rejection-store budget exhaustion also pauses,
  requeues and preserves the backlog. A Keycloak outage instead produces the
  API authentication/unavailable outcome; ingestion is unaffected because the
  consumer has no Keycloak dependency.
- `AC-ENV-11` runtime/operator/console env separation holds; no real secret
  appears in images, logs, URLs, `docker inspect` output or committed files;
  labelled synthetic fixtures are distinguished from real secrets; required
  values and Grafana/Keycloak admin credentials fail fast; env files are 0600.
- `AC-ENV-12` External containers, networks, volumes, ports and databases are
  unchanged; the audit/External subnet check is clean; backend 100% coverage remains
  enforced, including 100% per-file statements/lines/functions/branches for new
  allowlist, bind-host, consumer-health and config code; documentation commands
  match tests; `docs/security.md`, `docs/technical-team-review.md` and C-16
  record the exact exception (including database/vhost), guards, prohibitions,
  code-defined/non-configurable allowlist, shared-network residual and
  non-production posture.

### Acceptance traceability notes

`AC-13`/`AC-14`/`AC-15` from `docs/mvp-scope.md` map to the environment's
health, metrics and Compose-up acceptance. AC-14 must not claim the
unregistered batch gauges; the dashboard panels use only implemented metrics.
The canonical MVP AC-01–AC-16 are not claimed complete by M5.0; these are
not `AC-ENV-*` identifiers.

### Compose E2E strategy (D5)

The existing Playwright suite expects host webServer processes, a bypass
console on 5175 and test-only rate/rejection overrides. D5 approves a separate,
explicitly test-only Compose E2E configuration (for example a dedicated
`docker-compose.e2e.yml` override plus an `E2E_COMPOSE=1` Playwright switch)
that:

- is isolated from normal Compose development and is never included in
  production configuration;
- disables the host `webServer`;
- points the suite at the Compose stack on the existing 3100/3101/5174 ports;
- raises the API rate limit and rejection-store budgets to the same test
  values used by the host suite;
- runs a second console service on 5175 with `VITE_AUTH_DISABLED=true` only in
  the test-only profile, clearly labelled test-only; the primary console keeps
  `VITE_AUTH_DISABLED=false`;
- uses the runtime cursor key and test environment values without printing
  them;
- starts no host API/consumer/Vite processes.

The M4 tests themselves remain the acceptance suite; only their process
launch/endpoint configuration changes. Positive and negative boundary tests
must prove that the E2E profile can use the bypass, that the normal Compose
console and production configuration cannot, and that test-only services are
absent from the normal topology. If the separate profile cannot be
implemented, stop and report; do not weaken the boundary.

## Risks / Trade-offs

- The Compose endpoint allowlist is security-sensitive. Exact hosts/ports/
  paths, raw-plus-parsed canonical URL validation, rejection of
  query/userinfo/fragment/encoding/traversal overrides, all three gates,
  production fail-closed behavior and negative tests are mandatory; a
  code-defined list is preferred over a configurable wildcard.
- The internal JWKS is plain HTTP on a shared development bridge; sibling
  container/DNS spoofing is a documented development-only residual. A dedicated
  API↔Keycloak network or development HTTPS is a hardening option, not a
  production claim.
- Keycloak currently lacks a named volume. The D1 migration requires a
  one-time quiesce/backup/checksum/restore/recreate; the checked-in realm is
  synthetic, but session/realm state would otherwise be lost. Persistence is
  not claimed until the migration is verified. A verification failure stops
  implementation and is reported; no replacement or destructive operation is
  attempted.
- D2 Admin REST configuration is privilege-sensitive. It must use the narrow
  required role, exact documented changes, pre-change snapshot, idempotent
  re-run and failure rollback; a partial write must not become a destructive
  client replacement.
- D3 image provenance requires actual registry manifest evidence. A missing or
  unavailable digest is recorded as unresolved; it is never guessed.
- D5 test-only E2E authentication can be misconfigured into the normal
  topology. The separate profile, primary-console assertion, production
  exclusion and positive/negative boundary tests are mandatory.
- HMR file events can fail on Docker Desktop; polling is a fallback with a
  performance cost.
- Prisma generation needs a datasource URL at image-build time; a non-secret
  dummy URL must be used and verified not to leak into runtime.
- The existing dev database/broker contain test data and test queues/users;
  startup must not clean them.
- Prometheus/Grafana image pinning and dashboard panels can drift from the
  implemented metrics; verify at implementation.
- The docs phase map currently defines M5 as end-to-end acceptance; task 1.1
  and task 9.5 record the approved M5.0 Dockerized-environment scope exception.
- The current Keycloak container has no named volume and the existing root
  `.env` is combined; both are baseline migration/privacy tasks, not
  assumptions.
- The JWKS client's existing secure-URL gate must be updated with a tested exact
  exception; the endpoint allowlist alone is insufficient.
- The host fallback and Compose path both require maintenance; configuration
  drift is a risk.

## Remaining approval and implementation evidence

D1–D6 are approved and fixed. The only remaining approval gate is explicit
owner acceptance of this corrected M5.0 OpenSpec proposal (task 1.1).

Implementation evidence still required (not open policy decisions):

1. External image tags and verified immutable digests, including base-image
   digests and the actual acceptance image references; unresolved registry
   verification is reported, never guessed.
2. D1 Keycloak migration evidence (quiesce, checksums, restore/recreate,
   realm/client/user/role/mapper integrity, retained rollback) or a
   stop-and-report outcome.
3. D2 Admin REST evidence (preconditions/privileges, exact changes, idempotent
   second run, post-state verification, failure/rollback).
4. D5 Compose E2E test-only boundary evidence (positive and negative tests;
   normal console and production unaffected).
5. The requirement/scenario-to-task traceability record required by task 10.7.

## Open Questions

None blocking. The items above are implementation evidence requirements, not
unresolved owner decisions.
