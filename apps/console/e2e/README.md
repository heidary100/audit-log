# Console browser-E2E harness (M4 tasks 2.8 / 2.9)

This directory is **isolated server-side test infrastructure**. It lives
outside `apps/console/src` and is never imported by browser code, the Vite
bundle or `dist`. It publishes synthetic audit events through the existing M2
producer CLI and verifies the isolated development stack. It does not add an
API, bypass M2 ingestion, or talk to PostgreSQL/RabbitMQ from console/browser
code.

## Layout

| Path | Purpose |
|---|---|
| `prerequisites.spec.ts` | Live API/Keycloak/consumer/console health and exact `audit-console` redirect/post-logout checks. |
| `phase2-gate.spec.ts` | Real verifier/consumer Phase 2 attestation gate: verifier live/ready, consumer ready only after a verified success, success counter and verifier readiness metrics. |
| `i18n.spec.ts` | Browser-level Persian/RTL switch, reload persistence and English/LTR restore against the bypass Vite instance; the production default is unit-tested, not browser-tested. |
| `auth.spec.ts` | Real-browser OIDC login, callback cleanup, token claims, form-POST logout/state, suppression, 401/403, cross-tab and bfcache behavior. |
| `api-integration.spec.ts` | Real development API contract statuses (200/400/401/403/404) with server-side synthetic reader/no-role tokens. |
| `fixtures/types.ts` | Canonical event fixture types (subset of `docs/schemas/event.v1.schema.json`). |
| `fixtures/scenarios.ts` | Deterministic fixture matrix builders. |
| `harness/ids.ts` | Per-run deterministic UUID / trace-ref generation. |
| `harness/publish.ts` | Writes temporary JSON and invokes `pnpm -C ../api producer:send`. |
| `harness/visibility.ts` | Synthetic-token helpers that poll the REST API until events/batches are visible. |
| `support/rate-limit.ts` | Deterministic Playwright route-intercepted 429 fixture for later UI tests. |
| `scripts/publish-fixture.ts` | Targeted fixture publish command. |
| `scripts/verify-api-throttle.ts` | Separate real-throttle verification against a deliberately low-limit API. |
| `scripts/phase2-attestation-env.ts` | Per-run Phase 2 verifier/consumer environment: generated Ed25519 keypair/keyring, policy fingerprint probe, state/sequence initialization and a non-secret JSON report. |
| `global-teardown.ts` | Removes the generated Phase 2 attestation root at teardown, with retries and a detached fallback because Playwright runs teardown before stopping the webServers. |
| `../playwright.config.ts` | Chromium, `baseURL`, deterministic workers/timeouts and `webServer` health gates. |

## Prerequisites

From the repository root:

```bash
# 1. Isolated infrastructure only (never the other-* containers)
docker compose --env-file .env --env-file .env.operator -f infra/docker-compose.yml up -d
# audit-postgres 127.0.0.1:5433, audit-rabbitmq 127.0.0.1:5672/15672,
# audit-keycloak 127.0.0.1:8180

# 2. Database/broker setup if this environment is new (idempotent)
pnpm -C apps/api db:bootstrap
pnpm -C apps/api db:migrate
pnpm -C apps/api broker:bootstrap

# 3. Phase 2 managed policy (owner-approved, applied once per broker)
#    The verifier attests only when this policy exists. The Playwright harness
#    never applies it; it fails fast with this exact instruction when missing.
pnpm -C apps/api broker:policy:apply

# 4. Dependencies and the pinned browser
pnpm install --frozen-lockfile
pnpm -C apps/console exec playwright install chromium
```

`playwright.config.ts` starts the API with
`pnpm -C ../api exec nest start --watch`, a real Phase 2 policy verifier
(`pnpm -C ../api verifier:start`, metrics/health on 3102), the attested
ingestion consumer (`pnpm -C ../api consumer:start`, metrics on 3103) and the
console (`pnpm dev`) with health gates:

- API: `http://127.0.0.1:3100/health/ready`
- Verifier: `http://127.0.0.1:3102/health/ready`
- Consumer: `http://127.0.0.1:3103/metrics`
- Console: `http://127.0.0.1:5174/`

The verifier and consumer webServers use `reuseExistingServer: false`: an
already-running consumer on 3101/3102/3103 or a stale pre-Phase-2 consumer
must be stopped first. The failure is explicit; the suite never reuses a
pre-gate process. The API and console entries still reuse a correctly
configured existing server.

PostgreSQL, RabbitMQ and Keycloak are **not** managed by Playwright; they must
already be healthy. If they are not, the prerequisite tests fail with an
explicit message (they never skip silently).

### Phase 2 attestation harness

`e2e/scripts/phase2-attestation-env.ts` runs once per Playwright invocation
before the webServers are defined and prints a non-secret JSON report. It:

1. Loads `.env.operator` then `.env` (process environment wins) without
   printing any value.
2. Creates a private `mkdtemp` root (`0700`) with `challenges`, `attestations`,
   `keys`, `consumer` and `verifier` subdirectories.
3. Generates a per-run Ed25519 keypair: the PKCS#8 private key is `0600` and
   the public keyring is `0600` in the same private root.
4. Runs the read-only `pnpm -C apps/api verifier:fingerprint` probe with only
   the expected environment/broker binding and read-only management
   credentials. It never applies, changes or deletes broker policy.
5. Initializes the consumer acceptance state and verifier sequence with
   `consumer:state:init --confirm` and `verifier:sequence:init --confirm`.
   There is no reset; each run uses a fresh root.
6. Writes the generated private/state material **only** under the temp root.
   The management password goes into a `0600` file referenced by the report; the
   report itself and all console output contain no password (the management URL
   and username are non-secret operator metadata).

**Missing policy is a fail-fast error.** If `broker:policy:apply` has not been
run, the harness stops before Playwright starts anything and prints:
`The broker managed delayed-retry policy is missing ... Apply it first with
pnpm -C apps/api broker:policy:apply`. A missing keyring/policy/broker state is
never worked around and the gate is never bypassed. The current repository
verification stopped at this fail-fast because the development broker policy was
not applied; the verifier-signing/consumer-attestation path past the fingerprint
probe remains unexecuted until the documented prerequisite is met.

`globalTeardown` removes the temp root (including generated keys and state).
Because Playwright runs global teardown just before it stops the `webServer`
processes, removal is retried and a detached cleanup finishes shortly after the
runner exits if a live process still races it. If a previous run was killed
before teardown, the root stays under the OS temp directory with `0700`
permissions and can be removed manually; it is never committed.

> **Dev server note:** Playwright invokes the Nest CLI directly
> (`pnpm -C ../api exec nest start --watch`) because `tsx watch src/main.ts`
> cannot emit the decorator metadata Nest's DI requires, so the API fails at
> startup under `tsx`. This is a browser-E2E configuration choice only: the
> backend `package.json`, runtime behavior, the production `start` script and
> backend source are unchanged.

### API/consumer environment overrides

The checked-in root `.env` intentionally keeps the production-style placeholder
issuer and has no cursor key. Playwright passes these process-environment
overrides to the **API** webServer entry (values override `.env` without
editing it):

```text
NODE_ENV=development
KEYCLOAK_ISSUER_URL=http://127.0.0.1:8180/realms/audit-dev
KEYCLOAK_CLIENT_ID=audit-service
KEYCLOAK_AUDIENCE=audit-service
AUDIT_READ_SCOPE=global
AUDIT_SYNTHETIC_DATA_ONLY=true
AUDIT_CURSOR_HMAC_KEY=<per-run randomBytes(32).toString('base64')>
AUDIT_CURSOR_ACTIVE_KEY_ID=e2e-active
QUERY_RATE_LIMIT_MAX_REQUESTS=2000
QUERY_RATE_LIMIT_WINDOW_SECONDS=60
REJECTION_STORE_MAX_ROWS=5000
REJECTION_STORE_MAX_BYTES=67108864
```

The **consumer** webServer receives the generated Phase 2 shared environment
(expected binding/fingerprint, control directories, keyring, timing and its
acceptance-state path) plus `CONSUMER_METRICS_HOST=127.0.0.1`,
`CONSUMER_METRICS_PORT=3103` and the same test-only rejection budget
(`REJECTION_STORE_MAX_ROWS=5000`, `REJECTION_STORE_MAX_BYTES=67108864`). It
does not receive the cursor key or verifier-only keys. The **verifier**
webServer receives the verifier-only environment (private key, sequence/lock
paths, key id, health port 3102) and the management credentials from the
generated `0600` file.

The cursor key is generated in memory per run, shared by the API (the consumer
does not use it), never printed and never committed. Database and RabbitMQ
connection values come from the existing development `.env`. The rejection-store
budget is raised only for the E2E test processes because the long-lived
isolated development database already contains more than the 1000-row
development default; the bounded guard remains active and no rows are deleted.
If another required value is missing, fix the local override (or an untracked
`.env`) rather than weakening validation.

## Commands

```bash
pnpm -C apps/console typecheck
pnpm -C apps/console typecheck:e2e
pnpm -C apps/console test:e2e                 # full Playwright suite
pnpm -C apps/console test:e2e:prerequisites   # health/prerequisite specs only

# Publish one scenario (or all) through the M2 producer CLI
pnpm -C apps/console fixtures:publish -- redacted-entity-update
pnpm -C apps/console fixtures:publish -- all --wait

# Publish and assert the fixture matrix (redaction, masking, batch status/outcome)
pnpm -C apps/console fixtures:verify
```

## Phase 2 gate acceptance (`phase2-gate.spec.ts`)

The mandatory Phase 2 gate is a hard prerequisite, not a toggle. The suite
asserts through the Playwright `request` context that:

- the verifier `/health/live` and `/health/ready` return `200`;
- the consumer `/health/ready` returns `200` only once the gate persisted a
  verified success;
- consumer `/metrics` exposes `audit_policy_attestation_total{result="success"}`
  with a positive count (a failure-only state fails);
- verifier `/metrics` exposes `audit_policy_verifier_ready 1`.

These checks use bounded assertions and do not depend on exact timing or count
formatting. No test starts a consumer with the gate disabled.

## Language/RTL browser evidence (`i18n.spec.ts`)

Against the development bypass Vite instance on 5175, the test selects Persian
in the language switcher, asserts `<html lang="fa" dir="rtl">` and a visible
Persian label, reloads to prove persistence, then switches to English and
asserts `lang="en" dir="ltr"`. The production-build Persian default is covered
by unit tests; this is deliberately **not** a production-build browser default
test.

## Authentication E2E (`auth.spec.ts`)

`e2e/auth.spec.ts` drives the real development Keycloak with the synthetic
`audit-reader` and `audit-no-role` users. It verifies:

- a real console token has `iss=http://127.0.0.1:8180/realms/audit-dev`,
  `aud=audit-service`, `typ=Bearer`, the `audit.read` role and
  `preferred_username` (with the documented `sub` fallback);
- discovery is CORS-readable from `http://127.0.0.1:5174`;
- the custom logout form POST carries `id_token_hint`,
  `post_logout_redirect_uri=/` and `client_id=audit-console`, and Keycloak
  echoes the one-time `state` to the exact root return;
- callback `code`/`state` are removed, no token reaches storage or URLs, and
  only the pre-login pathname is restored (query state is dropped);
- logout returns to exact `/`, suppresses silent SSO across reload, and
  explicit sign-in still works;
- missing/tampered **and already-consumed** post-logout `state` is stripped, a
  blocked silent SSO shows sign-in after the bounded timeout and explicit
  login still succeeds, a controlled 401 is retried once after refresh, a
  persistent 401 starts sign-in, a 403 shows access-denied without sign-out,
  cross-tab sign-out is detected on the next load, Back after logout shows no
  audit data, discovery failure (including an issuer/origin mismatch) fails
  closed with a sanitized sign-out error and **no logout form POST**, and a
  second tab completes its own login flow against the shared adapter storage
  without disturbing the first.

Credentials default to the checked-in synthetic development fixtures. Override
them from the untracked runner environment with
`E2E_AUDIT_READER_USERNAME` / `E2E_AUDIT_READER_PASSWORD` and
`E2E_AUDIT_NO_ROLE_USERNAME` / `E2E_AUDIT_NO_ROLE_PASSWORD`. These values never
enter console source, `VITE_*` inputs or the browser bundle.

The publish command prints only synthetic identifiers, batch IDs, attempts and
(when `--wait`) API visibility metadata. It never prints credentials or full
audit payloads.

## Fixture matrix

All fixtures use the fixed development producer `admin-console-dev` with source
`admin-console` / `development` (the registry also permits `staging`). Each run
gets unique `batchId`, `eventId`, `requestId` and `correlationId` values derived
from the run ID. A per-run ID is generated by default; set `E2E_RUN_ID` to make
the derived identifiers reproducible across runs.

| Scenario | Events | Expected result |
|---|---|---|
| `redacted-entity-update` | 1 ENTITY UPDATE SUCCESS with sensitive `password`/`apiKey`/`token` keys | Stored event has `redactionApplied=true`, `[REDACTED]` values and `redactedPaths` for `/change/before/password`, `/change/after/password`, `/change/after/apiKey`, `/metadata/token` |
| `failed-login-unresolved` | 1 AUTHENTICATION LOGIN FAILURE with `UNRESOLVED` actor + claimed identifier | Stored actor identifier is removed (not recorded); `/actor/identifier` is a redacted path |
| `failed-logout-unresolved` | 1 AUTHENTICATION LOGOUT FAILURE with `UNRESOLVED` actor | Same redaction behavior as the failed login |
| `batch-complete-success` | 2/2 SUCCESS items | `COMPLETE`, `overallOutcome=SUCCESS` |
| `batch-complete-partial` | 3/3 items (2 SUCCESS, 1 FAILURE) | `COMPLETE`, `overallOutcome=PARTIAL` |
| `batch-complete-failure` | 2/2 FAILURE items | `COMPLETE`, `overallOutcome=FAILURE` |
| `batch-partial` | 2 of 3 items | `IN_PROGRESS` while inside the stale window, `missingCount=1`, no outcome |
| `batch-duplicate-sequence` | 2 items claiming sequence 0 | Second item rejected as `DUPLICATE_BATCH_SEQUENCE`; derived `INTEGRITY_ERROR` with a `DUPLICATE_SEQUENCE` issue |

`batch-partial` becomes `INCOMPLETE` only after the API's
`BATCH_STALE_AFTER_SECONDS` quiet period; the normal suite does not wait an
hour for that transition.

Visibility helpers:

- `waitForEventVisible(eventId)` polls `GET /v1/events/{eventId}`.
- `waitForBatchVisible('admin-console-dev', batchId)` polls the derived batch
  endpoint.

They use the synthetic `audit-reader` user and the documented development
password by default. Override with untracked `E2E_AUDIT_READER_USERNAME` /
`E2E_AUDIT_READER_PASSWORD` if needed. The fallback is a checked-in synthetic
development fixture, never a production credential.

## Throttle verification

The normal suite keeps the API throttle **enabled** and raises the test-only
threshold (`QUERY_RATE_LIMIT_MAX_REQUESTS=2000`) above the suite's request
rate. That is not evidence that the throttle works. Verify the real 429
behavior separately with a deliberately low-limit API:

```bash
# Terminal 1: a separate low-limit API (stop the normal API first)
QUERY_RATE_LIMIT_MAX_REQUESTS=2 QUERY_RATE_LIMIT_WINDOW_SECONDS=60 \
  pnpm -C apps/api exec nest start --watch

# Terminal 2
pnpm -C apps/console test:e2e:throttle
```

The script refuses non-loopback origins, sends unauthenticated `/v1/events`
requests, requires a `429` with a positive integer `Retry-After` and a
`application/problem+json` body, and confirms `/health/live` remains `200`.
It is intentionally not part of `test:e2e`.

`api-integration.spec.ts` covers the real API's 200/400/401/403/404
contracts with the server-side synthetic tokens. It deliberately does not
attempt 429: the separate low-limit throttle verification above is the
evidence that the server throttle works, and the normal suite stays below its
own threshold.

For deterministic UI tests, `support/rate-limit.ts` provides
`interceptRateLimit(page, { retryAfterSeconds })`, which route-fulfills `/v1`
GET requests with a 429 (with or without `Retry-After`) without touching the
real API throttle.

## Environment / credential boundary

- Browser code (`src`) never imports this directory, `pg`, `amqplib`, Prisma or
  broker credentials.
- The harness shells out to the existing M2 producer CLI as
  `audit-producer-dev`; the broker URL stays in the server-side `.env`.
- No direct database access is used for fixture creation. Any future read-only
  verification must remain server-side and must not bypass M2 ingestion.
- Generated fixtures are written to the git-ignored
  `apps/console/e2e/.tmp/fixtures/` directory and are temporary/server-side.
- Playwright output (`test-results/`, `playwright-report/`, `blob-report/`) is
  git-ignored. **Traces, screenshots and request attachments may contain
  synthetic development bearer tokens in headers. They must never be
  published, attached to external reports or committed.** Delete them before
  sharing any diagnostic bundle.
- Keycloak synthetic users and the development realm/client are checked-in
  **development fixtures**; production OIDC remains operations-owned (O7).

## Browser binary provenance caveat

The workspace pins `@playwright/test@1.65.2`, whose Chromium revision is
`1255`. In this environment the official Playwright CDN returned HTTP 403, so
Chromium `1255` was installed from the npmmirror mirror using Playwright
`1.65.2`. The Playwright version is **not** changed by the mirror workaround.
If the official CDN is unavailable again, the same pinned browser can be
fetched through the mirror:

```bash
PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright \
  pnpm -C apps/console exec playwright install chromium
```

Verify the installed browser with:

```bash
pnpm -C apps/console exec playwright install --dry-run chromium
```

## Known limitations

- **Two simultaneous Keycloak login-form submissions are not possible in one
  browser context.** Keycloak keeps a single browser-wide auth-session cookie,
  so opening two login pages and submitting both makes the two flows
  invalidate each other. The two-tab test therefore opens both tabs while
  signed out, completes the first tab's flow, and then completes the second
  tab's own flow (auto-completed by the existing SSO session) against the
  shared adapter `localStorage`. The adapter's distinct per-flow records are
  still exercised; a truly simultaneous pair of login-form submissions is not
  a supported Keycloak interaction.
- **Adapter-internal storage-full is a source-verified residual.** The E2E
  harness exercises the app-owned sessionStorage failure path with unit tests
  (the transaction write throws and login fails closed) and the real-browser
  two-tab login path. It does **not** safely force the `keycloak-js`
  internal `localStorage`/cookie store to quota in the shared development
  realm, so the adapter's storage-full/shared-storage behavior is verified
  from the pinned 26.2.5 source and recorded under D-M4-16, not claimed as a
  browser-tested behavior.
- **Real session expiry is covered without mutating the shared realm.** The
  `expiry.spec.ts` test logs in for real, revokes the synthetic user's real
  Keycloak sessions, advances the page clock, and observes the real refresh
  rejection and UI cleanup. The already-issued signed access token remains
  server-valid until its short expiry (stateless JWT); the console clears it
  and stops sending it. The unsuppressed automatic-login branch is unit-tested;
  the E2E sets the app-owned suppression flag so the recovery UI stays
  observable instead of following the redirect.
- Keycloak's public discovery/CORS responses do not reliably expose the
  client `webOrigins` allow-list (the token endpoint reflects the request
  `Origin`). The prerequisite suite therefore verifies the exact redirect URIs
  and post-logout redirect live, and asserts the exact `webOrigins` value in
  the checked-in realm fixture. Applying the client to a running realm uses the
  approved D2 Admin REST one-shot (`pnpm -C apps/api keycloak:config`) with the
  dedicated `KEYCLOAK_CONFIG_ADMIN_*` credentials and live owner approval. The
  historical host `kcadm` helper is not an approved M5.0 alternate path.
- The suite runs with one worker for deterministic fixture IDs and ordering.
- `reuseExistingServer: true` for the API and console means an already-running
  API/console is reused. If you started one manually, it must use the same E2E
  environment overrides; otherwise restart it or stop it before running the
  suite. The verifier and consumer entries set `reuseExistingServer: false`, so
  a stray process on 3102/3103 (or any pre-Phase-2 consumer) fails the run
  explicitly instead of masking a broken gate.


## Real Keycloak session expiry (M4 remediation)

`expiry.spec.ts` establishes a real browser session, verifies the synthetic
`audit-reader` has active Keycloak sessions, revokes them through the isolated
development Admin API (`POST /admin/realms/audit-dev/users/{id}/logout`), and
then advances Playwright's page clock so the real proactive token refresh fires.
The real token endpoint rejects the revoked refresh token, the console clears
its data and tokens, shows the signed-out/sign-in recovery state, and a
subsequent unauthenticated API request returns 401. The test also dispatches a
late `popstate`/`pageshow` and proves no audit data or token is restored.

The admin helper (`harness/keycloak-admin.ts`) is test-runner-only, never
imported by `src`/the bundle, uses the documented development bootstrap admin
and only the synthetic `audit-reader` user. It loads the repository-root
`.env.operator`/`.env` (explicit process env wins), so an operator who changes
`KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME/PASSWORD` for Compose uses the same values.
It never logs admin/access/refresh tokens. A 404 from the logout endpoint is
treated as "no active session".
