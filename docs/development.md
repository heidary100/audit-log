# Local Development and Repository Conventions

> **Document status:** Proposed — authoritative for repository conventions,
> the local environment plan, the toolchain baseline, the testing strategy
> and the phase map. Last revised 2026-12-08 (M4 phase 2: development-only
> browser client, same-origin console API, build-target guard and development
> header policy). Applies from the documentation phase onward.

## 1. Repository conventions

- **Branching (state verified 2026-12-06):**
  - The documentation work lives on `master`, which
    tracks a remote branch of the same name.
  - Local `develop` and `master` point at the initial commit and have no
    upstream.
  - No branch is created, deleted or switched without the repository
    owner's approval.
- **Commits and pushes:** nothing is committed or pushed without explicit
  approval from the repository owner. When the owner authorizes a checkpoint,
  use the Jira conventional subject
  `<type>(<JIRA-KEY>): <imperative summary>` — for example
  `feat(AUDIT-REF): establish audit service foundation`. Derive the ticket from
  the branch convention (`feature/AUDIT-…` → `AUDIT-REF`); if no ticket is
  unambiguous, ask the owner. Do not rewrite historical commits to add Jira
  references.
  - One-time hook activation (only when no existing custom `core.hooksPath`):
    `git config core.hooksPath .githooks`
  - The `.githooks/commit-msg` hook rejects a subject without a valid Jira key.
- **Approval workflow:** the repository owner reviews and approves all
  implementation decisions. Documents mark their status with the
  [status vocabulary](README.md#status-vocabulary) (`[CONFIRMED]`,
  `[PROPOSED]`, `[APPROVED]`, `[OPEN]`, `[ASSUMPTION]`, `[BLOCKER]`), and
  decisions are recorded as ADRs before code relies on them.
- **Secrets:** the environment is split into a git-ignored runtime `.env`
  (from `.env.example`) and a git-ignored operator `.env.operator` (from
  `.env.operator.example`); both examples contain names and safe placeholders
  only. Create the local files with `umask 077` and `chmod 600`. Operator
  credentials are never loaded by the API or consumer. The legacy combined
  `apps/api/.env` is ignored by the runtime, Prisma and operator loaders. No
  real URLs, realms, or credentials in the repository.
- **Docs:** the JSON Schema and OpenAPI files are canonical contracts;
  prose explains them. Keep docs concise; update affected documents and ADRs
  in the same change that alters a decision.

## 2. Local environment plan (next phases)

Proposed isolated environment via Docker Compose:

| Service | Image | Host port | Rationale |
|---|---|---|---|
| PostgreSQL | `postgres:18.7` (**proposed** in §3, pending owner approval; PostgreSQL 17+ provides `transaction_timeout`, required for the visibility horizon in [api.md §4](api.md)) | `5433` | `5432` is occupied by an unrelated container |
| RabbitMQ | `rabbitmq:4.4.1-management` (**proposed** in §3, pending owner approval; ≥ 4.3 required for quorum-queue `nack` semantics in [messaging.md §6](messaging.md)) | `5672` / `15672` | Currently free on this machine |
| Keycloak (development realm) | `quay.io/keycloak/keycloak:26.4.7@sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007` (index digest; dev fixture only) | `8180` | Development-only authentication fixture (O7); port free |
| Service | to be built | `3100` | `3000` is occupied by an unrelated container |
| Console (dev server) | Vite 8 | `5174` | `5173` is occupied by an unrelated container |

Rules:

- **Never** use the unrelated local database, Redis, or containers for this
  project.
- Own Docker network and named volumes; own database and credentials.
- Compose health checks for the database and broker; the service waits for
  healthy dependencies.
- The demo may define a development-only Keycloak realm. If so, it is
  clearly labelled development-only and never used in production.
- Local connections use plain AMQP and HTTP on localhost (see
  `.env.example`). Production requires TLS for the REST API and broker
  connections (NFR-08); TLS termination is deferred
  ([mvp-scope.md §4](mvp-scope.md#4-deferred)).

### 2.1 Quorum queue configuration for development vs. production

- By default, declaring a RabbitMQ quorum queue requests an initial group size
  of 3 members (`x-quorum-initial-group-size = 3`), which requires at least 2
  online RabbitMQ nodes at declaration time and cannot be satisfied by a
  single-node local development broker.
- **Development-only setting:** for the single-node local Docker Compose
  broker, `audit.events.ingest` and `audit.events.dlq` are declared with
  `x-quorum-initial-group-size = 1`.
- **No fault tolerance in development:** a one-member quorum queue provides
  **no node-failure tolerance** and exists solely to exercise quorum-queue
  delivery-count, poison-message, and dead-letter semantics on a single local
  container.
- **Production requirement:** production deployments must use a suitably sized
  multi-node RabbitMQ cluster and an appropriate odd quorum group size —
  normally **3 members** for a 3-node deployment.
- **Safety guard:** the development setting (`x-quorum-initial-group-size = 1`)
  must **never** silently become a production default. Queue declaration or
  provisioning configuration must default to an odd multi-node group size
  (3) and permit `1` only when an explicit local-development override is set.

### 2.2 Console development environment (M4)

The read-only console runs on the **canonical development origin
`http://127.0.0.1:5174`**. The development realm registers only that host:
`localhost` is **not** a valid redirect URI or web origin, so open the console
at `http://127.0.0.1:5174/`.

**Development-only browser client.** `infra/keycloak/audit-dev-realm.json`
contains the public client `audit-console`:

- public client, `bearerOnly: false`, no client secret;
- Authorization Code flow enabled; implicit flow, direct access grants and
  service accounts disabled; PKCE `S256`;
- exact valid redirect URIs
  `http://127.0.0.1:5174/auth/callback` and
  `http://127.0.0.1:5174/silent-check-sso.html`;
- exact web origin `http://127.0.0.1:5174`;
- exact post-logout redirect `http://127.0.0.1:5174/` in Keycloak's separate
  post-logout redirect list (no wildcard);
- default scopes `profile`, `roles`, `basic`, `web-origins`, `acr`; no
  `offline_access`;
- an `audit-service` audience mapper on the access token.

The existing `audit-service` client and synthetic users (`audit-reader`,
`audit-no-role`) are unchanged. All realm/client/role values remain
development placeholders; production OIDC remains operations-owned (O7).

`--import-realm` only imports a realm that does not exist. Apply the client
idempotently to the running development realm with the approved D2 Admin REST
one-shot:

```bash
# requires .env.operator with the dedicated KEYCLOAK_CONFIG_ADMIN_* credentials
# and live owner approval
pnpm -C apps/api keycloak:config
```

The one-shot requires the existing `audit-console` client; it never creates,
deletes or recreates a client. It preserves protocol-mapper ids, verifies the
complete fixture and is a no-op on a second run. See
[`infra/keycloak/README.md`](../infra/keycloak/README.md). The historical host
`kcadm` script is out of M5.0 scope and is **not** an approved alternate path.

A fresh realm can be verified offline without starting a server or publishing a
port (the container filesystem is discarded; no volume is created):

```bash
docker run --rm --network none \
  -v "$PWD/infra/keycloak/audit-dev-realm.json:/tmp/realm.json:ro" \
  --entrypoint /bin/bash \
  quay.io/keycloak/keycloak:26.4.7@sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007 \
  -lc '/opt/keycloak/bin/kc.sh import --file /tmp/realm.json'
```

**Same-origin API.** `apps/console/.env.example` leaves
`VITE_API_BASE_URL` empty. The browser requests relative `/v1` and `/health`
paths; Vite proxies them to the loopback API at `127.0.0.1:3100`. Requests use
`credentials: 'omit'`. The console rejects a cross-origin, protocol-relative,
credentialed, non-HTTP(S), backslash, percent-encoded or ambiguous API base
before any request; no backend CORS is added. A production deployment must
provide the same same-origin `/v1` gateway.

**Development fixtures only.** The `audit-dev` realm, `audit-console` client,
`127.0.0.1:8180` Keycloak URL, `127.0.0.1:5174` console origin and synthetic
passwords are labelled non-secret development fixtures, not production
placeholders. Production placeholders remain `example.invalid`, `change_me`
and empty values.

**Browser session and logout behavior (M4).** Access, refresh and ID tokens
stay in `keycloak-js` memory only, except the ID token is transiently placed in
the top-level logout form body during the custom form-POST logout. Tokens are
never written to browser storage, URLs, application logs or telemetry. The console initializes Keycloak once
(single-flight across React StrictMode double effects) with `onLoad:
'check-sso'`, `checkLoginIframe: false`, `silentCheckSsoFallback: false`,
PKCE `S256`, `responseMode: 'fragment'`, `enableLogging: false`, the exact
`http://127.0.0.1:5174/auth/callback` redirect on init and every login, and
the exact `http://127.0.0.1:5174/silent-check-sso.html` silent-check URI.
Initialization is bounded by a 15-second development app-level timeout (final
value T9); after it, the adapter is neutralized and late init/auth/token events
are cleared and never create an app session or authenticated request.

The app owns four tab-scoped `sessionStorage` keys separate from the
adapter's `kc-callback-*` storage:
`audit-console.auth.login-transaction` (one-time callback replay marker plus
path-only return route), `audit-console.auth.pending-login` (cookie-fallback
root-restart return path), `audit-console.auth.logout-state` (one-time logout
`state`) and `audit-console.auth.silent-sso-suppressed`
(suppression/logout-pending flag). The transaction records use a 10-minute TTL
with startup cleanup of expired entries only. Login restores only the pre-login
pathname; filter, ordering, page-size and cursor query state are neither sent
to Keycloak nor restored. A 401 waits for an in-flight coalesced refresh and is
retried once; a remaining 401 starts sign-in, while 403 remains an
authorization-denied state without sign-out or retry.

Sign-out replaces the adapter `logout()` with a custom top-level form POST to
the discovery-validated `end_session_endpoint` (exact issuer equality, HTTPS,
or loopback HTTP only in development, endpoint on the issuer origin, 10-second
development discovery timeout). The form sends `id_token_hint`,
`post_logout_redirect_uri` (exact `http://127.0.0.1:5174/`), the one-time
`state` and the OIDC `client_id` `audit-console`; the ID token exists only in
the form body, request-body logging is disabled, and the token is never cached.
Suppression is set before submit so an unobservable post-submit failure leaves
the next load suppressed; a pre-submit discovery/endpoint failure clears local
state and shows a sanitized sign-in failure. The post-logout `?state=` return
is validated and replaced away by a pre-init bootstrap guard before Keycloak
init or silent check; missing, mismatched, reused or expired state keeps
suppression set and shows sign-in, and the value is never forwarded to the API.
With suppression set, Keycloak is initialized minimally (no `onLoad`, silent
check or 3p-cookie machinery) so explicit sign-in works without relying on
silent SSO.

`pageshow` with `persisted` and every Back/Forward `popstate` force a fresh
session validation, clear rendered audit data first and never trust
`event.isTrusted`. Cross-tab sign-out is detected by the next refresh or 401;
`onAuthLogout` (iframe-only) is not relied on. Under D-M4-16 Option A the
adapter transaction record is same-origin and shared across tabs (not
tab-isolated); if `localStorage` is unavailable the adapter's JS-readable
60-minute cookie fallback sets no `Path`, so a nested-route login restarts from
`/` with the return path stored separately or fails closed. Neither behavior is
claimed as tab-scoped or production-hardened.

**Headers.** The development server sets path-scoped headers without touching
HMR: the console document is `X-Frame-Options: DENY`,
`frame-ancestors 'none'`, `Cache-Control: no-store`,
`Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`;
`/silent-check-sso.html` (and its external script) is
`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`, `no-store`,
`no-referrer` and `nosniff`. Vite is allowed to overwrite static
`Cache-Control`; the middleware re-asserts the path-scoped values immediately
before the response flushes. Hashed assets keep normal caching and never get
document framing headers.

The production gateway policy is codified and unit-tested in
`apps/console/src/lib/gateway-policy.ts`: the full document CSP (with the one
configured Keycloak origin, no inline scripts or eval), `frame-ancestors
'none'`, `Referrer-Policy: no-referrer`, nosniff, HTML/silent-check
`Cache-Control: no-store`, HSTS and access-log query-string redaction for the
console document (including the post-logout `/` return), `/auth/callback`,
`/silent-check-sso.html`/`.js` and `/v1/events` (including event detail).
Static asset version queries are preserved. Deploying the gateway, TLS/HSTS
termination and verifying those headers in the target environment are
operations-owned (O7); no production gateway is deployed from this
repository, and development-only Vite HMR allowances never become production
policy.

**Build target.** `pnpm -C apps/console build` sets
`VITE_BUILD_TARGET=production`. A bare `vite build`, `vite build --mode
development`, or `NODE_ENV=development vite build` without that target fails
closed. The effective production predicate uses `VITE_BUILD_TARGET`;
`import.meta.env.PROD` is a secondary assertion. A production-target runtime
rejects the development realm/client, placeholder values, loopback or
non-HTTPS Keycloak URLs and the development bypass with a sanitized
configuration error. `pnpm -C apps/console dev` remains a development build.

## 3. Toolchain (proposed baseline pending owner approval)

The following versions are the **implementation baseline used by the M1
foundation**. They remain a **proposed baseline pending formal owner
approval** (T10); the owner authorized M1 implementation on this baseline.
Package manifests, lockfiles, Compose files and application code now exist
from M1; the canonical contracts remain under `docs/schemas/` and are not
duplicated.

| Component | Proposed baseline (pending owner approval) | Compatibility rationale and lifecycle notes |
|---|---|---|
| Node.js | **24 (Maintenance LTS)** (host currently has `v24.21.0`) | Node.js 24 entered **Maintenance LTS** in October 2026 — it is no longer Active LTS (Node.js 26 is). Kept as the proposed baseline because **Prisma ORM 7 explicitly documents Node.js 24 support** (`^24.0.0`) and tests Active and Maintenance LTS lines. |
| pnpm | **12.17.0** (proposed exact package-manager pin; recorded via `packageManager` in `package.json` at scaffolding) | Exact patch pin makes installs reproducible regardless of the host's installed pnpm (host currently has 12.25.1); deterministic lockfile resolution and strict dependency isolation. |
| TypeScript | **6.0.3** (proposed exact compiler pin) | Current 6.x stable; satisfies the `@nestjs/schematics` v12 peer requirement (`typescript ^6.0.0`); compiled with `strict: true`. |
| NestJS | **Current compatible stable release** (`@nestjs/*` 12.x stable) | Current stable major line (12.6.x at the time of writing); NestJS 12 applications run on Node.js 24 (Node 20.19+ required); `@nestjs/schematics` v12 requires **TypeScript 6** as a peer dependency; supports the modular monolith architecture (ADR-0001). |
| Prisma ORM | **7.x stable** | Current stable major line supporting Node.js 24 LTS and PostgreSQL 18; used for typed queries and schema management alongside raw SQL migrations for partial unique indexes, check constraints, and role grants (ADR-0002). |
| PostgreSQL | **18.7** | Current stable PostgreSQL 18 release; includes `transaction_timeout` (introduced in PostgreSQL 17), which is required to bound maximum ingestion transaction duration below `INGEST_VISIBILITY_LAG_SECONDS` (§4.1, [api.md §4](api.md)). |
| RabbitMQ | **4.4.1** | Current 4.4.x release (≥ 4.3 required so `basic.nack(requeue=true)` does not increment quorum-queue `delivery-count` during dependency-outage pauses; [messaging.md §6](messaging.md)). **Support-window requirement:** RabbitMQ community releases have a relatively short support lifecycle; operations must schedule an upgrade review before RabbitMQ 4.4 community support ends. |
| Keycloak | **26.4.7** development-only image, exact tag + index digest pinned in `infra/docker-compose.yml` | The checked-in `audit-dev` realm, `audit-service`/`audit-console` clients, `audit.read` role and synthetic users are development fixtures only. Production realm/client/role configuration remains **[OPEN]** ([decision register O7](decision-register.md#1-organizational-decisions)). |

Additional toolchain rules:

- TypeScript 6.0.3 in strict mode (`strict: true`) — required by the
  `@nestjs/schematics` v12 peer dependency (`typescript ^6.0.0`); strict
  checking is preserved (also the `nest new` default).
- `engines` and `packageManager` fields are pinned in `package.json` when
  Phase 2 scaffolding is approved.
- No global CLI requirements (Nest CLI and Prisma CLI will be local dev
  dependencies).
- **Nest CLI runtime requirement:** NestJS 12 applications run on Node.js 24;
  however, the Nest CLI's generators (`nest new`, `nest generate`) require
  Node.js 22.22.3+, 24.15+, or 26+. The existing host runtime (Node.js
  24.21.0) satisfies this requirement.
- **Module format:** ESM (`"type": "module"` in `package.json`) with a
  TypeScript **NodeNext-compatible** configuration (`module` /
  `moduleResolution` = `nodenext`, explicit `.js` extensions on relative
  imports).
- **Test runner:** **Vitest**. NestJS 12's `nest new` default is ESM with
  Vitest (CommonJS selects Jest). ESM is also Prisma 7's documented setup —
  its docs require `"type": "module"` in `package.json`. This aligns the
  Phase 2 foundation with both defaults. ESM is the **recommended** choice
  for this new project, **not** the only module format NestJS supports.

## 4. Testing strategy (outline, for later phases)

- **Unit:** validation, redaction, dedupe, query filters (Vitest; see §3).
- **Integration:** ingest → store → query against a disposable PostgreSQL
  instance, including the required concurrent-transaction incremental
  pagination test (§4.1).
- **Contract:** in CI, compile the event schema with Ajv (draft 2020-12,
  `strict: true`, formats asserted) and run positive/negative fixtures; lint
  the OpenAPI file with Redocly using a committed `redocly.yaml` that extends
  `recommended` and sets `no-invalid-media-type-examples` and
  `no-invalid-schema-examples` to severity `error` with
  `allowAdditionalProperties: true` (the default option injects closed-object
  checks into `if`/`then` branches and yields false positives; the default
  severity is only `warn`, so real example errors would not fail CI); always
  pass the config explicitly (Redocly silently auto-discovers a
  `redocly.yaml` in the working directory); bundle the contract and lint the
  bundle; run cross-contract checks. **Source-based parameter-reference rule:**
  the cross-contract check that verifies query/path parameters reference
  `./event.v1.schema.json#/$defs/…` (and that `AuditEventV1` references
  `./event.v1.schema.json` rather than duplicating definitions) must inspect
  the **unbundled OpenAPI source (`openapi.v1.yaml`)**, never the serialized
  bundle output (bundling rewrites external `$ref` targets into internal
  `#/components/schemas/…` pointers). Do not add an `$id` to the event schema
  without re-running the bundle check — a placeholder `$id` broke the bundle
  in Phase 1.5. The Phase 1.5 suite (docs/reviews/phase-1.5-resolution.md §6) is
  the starting point. YAML/JSON parsing alone is not validation.
- **E2E (demo):** acceptance criteria AC-01…AC-16 from
  [mvp-scope.md](mvp-scope.md).
- **Coverage gates (M4):** the backend keeps the mandatory 100%
  statements/branches/functions/lines gate with full-source inclusion. The
  console also uses full-source inclusion with the D-M4-01 **100% global and
  per-file** gate for all four metrics; no coverage-ignore directives are
  allowed, and only tests/setup/type declarations are excluded. Console
  E2E/axe/privacy evidence is separate from unit coverage.

### 4.1 Required Phase 2/ingestion verification test: incremental pagination under concurrent transactions

To validate that `order=receivedAt.asc` incremental traversal cannot
permanently miss events when concurrent ingestion transactions commit out of
`receivedAt` order ([api.md §4](api.md)), the automated test suite must
include an integration test against live PostgreSQL (≥ 17; proposed 18.7)
that executes the following sequence against the real implementation:

1. **Begin** an ingestion database transaction (`T1`).
2. **Insert** an audit event inside `T1` so that its `receivedAt` timestamp
   (`t_event`) is assigned from the database clock inside `T1`.
3. **Hold `T1` open** (uncommitted) while a later event commits at
   `t_later > t_event` (or while wall-clock time advances).
4. **Advance the query watermark / poll `GET /v1/events?order=receivedAt.asc`**
   to a point where the query evaluation timestamp is beyond `t_event`.
5. **Commit `T1`** (within the database-enforced `transaction_timeout`).
6. **Verify** that an incremental reader resuming from the cursor returned in
   step 4 **cannot permanently miss** the event from `T1`: because the query
   applies the server's visibility horizon
   (`receivedAt ≤ now − INGEST_VISIBILITY_LAG_SECONDS`) and
   `INGEST_VISIBILITY_LAG_SECONDS` strictly exceeds the enforced PostgreSQL
   `transaction_timeout` (requiring PostgreSQL 17+), step 4 did not advance the
   reader's cursor past `t_event` while `T1` was still uncommitted, and a
   subsequent poll after the visibility horizon passes `t_event` returns the
   event from `T1` exactly once. (Conversely, verify that if an ingestion
   transaction is held open longer than `transaction_timeout`, PostgreSQL
   aborts it so it can never commit behind an already-advanced watermark.)

This test must validate the live query and transaction-timeout implementation,
not merely restate the intended guarantee.

### 4.2 Cursor signing and local key handling

**Observed development-realm token (2026-12-07, Keycloak 26.4.7).** A
password-grant token for synthetic user `audit-reader` carries
`iss=http://127.0.0.1:8180/realms/audit-dev`, `aud=audit-service`,
`typ=Bearer` in the payload, and the audit-read role in
`realm_access.roles`. `audit-no-role` has no `realm_access` roles. These values
align `KEYCLOAK_TOKEN_TYPE=Bearer` and `KEYCLOAK_ROLE_SOURCE=realm` with the
verifier; role/claim placement remains O7/open for production.

Generate the local development cursor key without printing it. The snippet
rewrites only the two cursor lines in the git-ignored runtime `.env`
(preserving every other value), uses 48 cryptographically random bytes encoded
as base64, and never echoes the key or the key ID. It is runtime-only: the key
never belongs in `.env.operator` and is never committed.

```bash
# from the repository root; writes .env and prints no secret
node -e '
const { readFileSync, writeFileSync, chmodSync, renameSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const path = ".env";
const key = randomBytes(48).toString("base64");
const id = "local-dev-1";
const lines = readFileSync(path, "utf8").split("\n");
const kept = lines.filter(
  (line) =>
    !line.startsWith("AUDIT_CURSOR_HMAC_KEY=") &&
    !line.startsWith("AUDIT_CURSOR_ACTIVE_KEY_ID="),
);
if (kept.length > 0 && kept[kept.length - 1] === "") kept.pop();
kept.push(`AUDIT_CURSOR_HMAC_KEY=${key}`, `AUDIT_CURSOR_ACTIVE_KEY_ID=${id}`, "");
const tmp = `${path}.tmp`;
writeFileSync(tmp, kept.join("\n"), { mode: 0o600 });
chmodSync(tmp, 0o600);
renameSync(tmp, path);
'
```

- `AUDIT_CURSOR_HMAC_KEY` contains canonical base64 that decodes to at least
  32 bytes of cryptographically random key material. It is required; there is
  no hardcoded or fallback key. The optional previous key meets the same
  decoded-length rule; active/previous key IDs (1–64 characters
  `[A-Za-z0-9._-]`) and material are distinct. The local development secret is
  stored only in the git-ignored `.env`; `.env.example` contains an empty
  placeholder.
- A cursor carries its version, active key identifier, ordering, keyed filter
  fingerprint, exact sort timestamp, public `eventId` anchor, issue time and
  expiry. It is signed with HMAC-SHA256 and verified in constant time. The
  internal storage row id is not placed in the cursor. Generated cursors stay
  within the 512-character contract limit.
- `AUDIT_CURSOR_TTL_SECONDS` configures expiry. Invalid, expired, tampered,
  unknown-key or filter/order-mismatched cursors return `400`. New cursors use
  the active key; during rotation the previous key
  (`AUDIT_CURSOR_PREVIOUS_HMAC_KEY`/`AUDIT_CURSOR_PREVIOUS_KEY_ID`) is accepted
  only until outstanding cursors expire. Both sorting modes use the same
  semantics.
- Production key management and secret-manager integration are
  operations-owned and out of M3 scope; no production secret-management
  infrastructure is specified here.

### 4.3 M3 production safeguards

- Global `audit.read` access (`AUDIT_READ_SCOPE=global`) is permitted only with
  `NODE_ENV=development`, `AUDIT_SYNTHETIC_DATA_ONLY=true`, and loopback
  database, issuer, explicit JWKS (if configured) and broker hosts. Production
  startup fails closed until product-level authorization (O1) is approved. The
  synthetic-data attestation is an operator assertion; the service cannot
  prove local data is synthetic.
- Production startup fails when development Keycloak settings, placeholders
  or the development realm are used (O7), and requires explicit
  security-relevant numeric values (cursor TTL, clock tolerance, JWKS
  cache/timeout, throttle, visibility lag, transaction timeout, batch
  staleness); development defaults are not inherited in production (T9).
- M3 generates no read-audit events and makes no production accountability
  claim (O2). Identifier search is deferred (T5); `actorIdentifier` is absent
  from v1.
- `/v1` response hardening is implemented (`no-store`, nosniff, no-referrer,
  no ETag). HSTS remains gated by `ENABLE_HSTS` and is emitted only for a
  direct TLS request (`request.secure`). No trusted-proxy setting is approved,
  so client forwarding headers are not trusted; a TLS-terminating proxy must
  own HSTS when it terminates TLS upstream.
- Both API bootstrap and the ingestion consumer verify the live
  `SHOW transaction_timeout` on their own audit_app pool before serving or
  consuming; a non-zero value no greater than
  `INGEST_TRANSACTION_TIMEOUT_MS` and strictly below the visibility lag is
  required.

### 4.4 Runtime and operator environment boundary

Two git-ignored files at the repository root replace the legacy combined
layout. Neither file is committed; create them with `umask 077` and keep both
at `chmod 600`.

| File | Owner/loader | Contents |
|---|---|---|
| `.env` | API, consumer | Runtime values only: `NODE_ENV`, `PORT`/`HOST`, consumer metrics host/port, `DATABASE_URL` as `audit_app`, `AMQP_CONSUMER_URL` as `audit-consumer-dev`, limits, registry/schema paths, Keycloak issuer/JWKS, cursor settings (including the real local `AUDIT_CURSOR_HMAC_KEY`) and query/batch settings. |
| `.env.operator` | Compose interpolation; `db:bootstrap`, `db:migrate`, `broker:bootstrap`, `producer:send`; Grafana receives only its two mapped values | Operator-only credentials: `POSTGRES_*`, `RABBITMQ_DEFAULT_*`, `RABBITMQ_VHOST`, migration/bootstrap/producer URLs, RabbitMQ management URL, `KEYCLOAK_BOOTSTRAP_ADMIN_*`, `KEYCLOAK_CONFIG_ADMIN_*` and `GRAFANA_ADMIN_*`. Compose maps only `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` to Grafana's `GF_SECURITY_ADMIN_USER` / `GF_SECURITY_ADMIN_PASSWORD`; it is not mounted wholesale. |

- **Shared keys:** `NODE_ENV`, `DB_BOOTSTRAP_CREATEDB` and
  `INGEST_TRANSACTION_TIMEOUT_MS` are runtime/operator settings, not operator
  credentials. The runtime schema validates them and the operator role
  bootstrap also reads them, so they intentionally appear in both examples.
- **No operator credentials at runtime:** the API and consumer load only
  `.env`. `validateEnv` also deletes the exact `RUNTIME_OPERATOR_ONLY_KEYS`
  list from the merged configuration and `process.env` as defense in depth.
- **Grafana mapping:** Compose passes only the two mapped `GF_SECURITY_ADMIN_*`
  values to Grafana. Missing `GRAFANA_ADMIN_USER`/`GRAFANA_ADMIN_PASSWORD`
  fails Compose interpolation. An existing `grafana.db` password is not reset
  by changing the environment; use the documented owner-approved CLI reset
  after a verified backup.
- **Console dev-server values are not in the root `.env`.** Vite reads
  `apps/console/.env`/`.env.local` in host mode, and Compose passes
  `DEV_SERVER_HOST`/`DEV_API_PROXY_TARGET` as process environment; neither path
  loads the repository-root `.env`. They appear in `.env.example` only for
  completeness/central reference.
- **Legacy file ignored:** `apps/api/.env` is no longer loaded by the API,
  consumer, Prisma config, test helper or operator scripts. It is kept only
  because the owner has not authorized deleting it.
- **Permissions:** `.env` and `.env.operator` are `0600` (or created under
  `umask 077`) and never printed; `docker inspect` and container
  `/proc/1/environ` are treated as secret-bearing.

## 5. Definition of done (documentation phase)

- Every deliverable document exists and cross-references correctly.
- No secrets, no invented company environments.
- The JSON Schema compiles under Ajv 2020-12 strict mode; embedded examples
  validate; negative fixtures fail at the intended location.
- The OpenAPI document passes Redocly lint with zero errors, bundles with
  every external `$ref` resolved, and the bundle lints with zero errors.
- Cross-contract checks pass (source-based check that filters reference
  event-schema definitions in `openapi.v1.yaml`; examples and component
  schemas validate under Ajv independently of Redocly).
  (Phase 1 used "parses as valid YAML" as its criterion, which missed six
  OpenAPI 3.1 errors — see the Phase 1.5 report.)
- ADRs exist for every major architecture choice.
- Proposed vs. confirmed vs. open status is explicit everywhere.

## 6. Phase map

| Phase | Content |
|---|---|
| 1 | Architecture baseline and documentation |
| 1.5 | Semantic review resolution ([report](reviews/phase-1.5-resolution.md)) |
| 1.6 | RabbitMQ, rejection-store and operational corrections |
| 1.6.1 | Toolchain version correction |
| 1.6.2 | NestJS 12, Prisma 7, TypeScript 6, ESM and Vitest alignment |
| — | Documentation review for technical-team presentation, 2026-12-06 ([record](reviews/documentation-review-2026-12-06.md)) |
| 2 | Scaffolding: NestJS app, toolchain pins, Compose environment, CI skeleton (**implemented as the M1 foundation, 2026-12-06; accepted by the owner 2026-12-06**) |
| 3 | Data foundation: Prisma schema, migration, indexes |
| 4 | Ingestion slice: RabbitMQ consumer, validation, redaction, dedupe |
| 5 | Query slice: REST API, Keycloak auth, pagination |
| 6 | Batch semantics and simulated auth events |
| 7 | Hardening, metrics, tests, docs refresh |

The owner's implementation milestones map onto these phases: M1 =
foundation (Phase 2), M2 = ingestion (Phases 3–4), M3 = query and
authentication (Phase 5), M4 = web console, M5 = end-to-end acceptance.

**M3 exception:** the owner scoped the read-only batch-derivation endpoint and
query metrics into M3. This is a deliberate milestone exception; the remaining
Phase 6 (real/simulated authentication event capture and related work) and
Phase 7 hardening work are unchanged.

Phases 2 and later are proposals; the repository owner decides scope and
order. Phase 2 needs owner approval of the baseline (or of specific ADRs)
and of the toolchain (T10).
