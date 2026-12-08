# Proposal: Implement the Admin Audit Console (M4)

## Why

M3 delivered an accepted, read-only query API and development Keycloak
authentication, but the console is still a scaffold: it fetches one unfiltered
page, has no cursor or filter controls, does not render structured changes, and
has no live batch lookup. The client still carries the removed
`actorIdentifier` query parameter, and the checked-in development realm has no
browser client. The console also defaults to a direct cross-origin API call
while the API has no CORS support.

M4 turns that scaffold into the read-only audit console promised by the MVP,
using the accepted M3 contract as the sole data source. It does not add backend
endpoints, change the canonical contracts, resolve production authorization, or
claim production readiness.

## What Changes

- Add a development-only Keycloak public client for the console
  (`audit-console`) using Authorization Code flow with PKCE S256, the existing
  `audit.read` realm role and the existing `audit-service` audience. Keep all
  realm/client/role values development placeholders; O7 remains open.
- Implement Keycloak OIDC sign-in and custom RP-initiated form-POST logout,
  session initialization, token refresh and expiry recovery, protected routes,
  and distinct 401 vs 403 handling. Keep access/refresh tokens in memory only.
  `keycloak-js@26.2.5` primarily stores security-sensitive PKCE/state/nonce/
  redirect/login metadata in localStorage, with a JS-cookie fallback, one-hour
  expiry, one-time removal and same-origin/cross-tab visibility. The fallback
  has no `Path`, so nested-route logins are handled by a root-start or clear
  fail-closed; late silent-check callbacks after timeout are neutralized.
  Option A (recommended) accepts this adapter-owned token-free residual; Option
  B is an alternative OIDC client/maintained fork. No second app-managed
  PKCE/OIDC-state store is added, and no transaction material or explorer query
  state is logged. The adapter also supports POST logout with
  `id_token_hint`/`client_id`/`post_logout_redirect_uri` but no public
  `state`; the one-time-state custom form is an intentional extension for
  validation, not a workaround. Its suppression marker is separate from
  `kc-callback-*` storage, and the ID token stays only in the form body, whose
  logging is disabled.
- Constrain the existing development auth bypass to development builds; a
  production build must ignore it and use Keycloak. The bypass remains visibly
  labelled and is not production authentication.
- Replace the console's direct cross-origin default with same-origin `/v1`
  requests through the existing Vite proxy in development. Do not add backend
  CORS; production deployment must provide a same-origin API gateway or an
  explicitly approved CORS policy in a future change.
- Build the event explorer: all query filters exposed by
  `docs/schemas/openapi.v1.yaml`, exact enums and validation,
  URL-authoritative filter/order/page-size state, browser-history-held opaque
  cursor pagination (cursor never in the console document URL; sent only as
  the `/v1/events` API query), both supported orderings, active-filter
  indication, and loading/empty/error/retry/authorization-denied states.
- Build the event detail view: stored-event envelope, readable timestamps and
  identifiers, structured `change.before`/`after`/`attempted` rendering,
  redaction indicators and `[REDACTED]` values, safe escaped JSON rendering,
  and missing/malformed/unavailable-data handling.
- Build the batch result view: lookup by `producerId` and `batchId`, the
  documented status and outcome rules, declared/observed/succeeded/failed/
  missing counts, integrity issues, timestamps, and no invented batch list or
  summary endpoint. Link from an event with `batch` metadata where available.
- Preserve and extend the existing shell, light/dark theme and component system
  with responsive layouts, semantic tables, keyboard operation, focus
  management, accessible state announcements and WCAG-oriented contrast.
- Remove the stale `actorIdentifier` parameter from the console client/types
  and add a console-to-OpenAPI parameter-parity test. No `actorIdentifier`
  query is ever sent.
- Add console unit/component tests, API-integration tests, browser E2E tests
  against the development environment, authentication/authorization UI tests
  and accessibility checks. Keep the backend 100% coverage gate unchanged.

## Capabilities

### New Capabilities

- `audit-console-authentication`: Keycloak OIDC login/logout, protected routes,
  token lifecycle and expiry recovery, development-only bypass constraints,
  and distinct 401/403 handling.
- `audit-console-event-explorer`: event list filters, URL/history state,
  ordering, browser-history cursor pagination, active-filter presentation, and
  list loading/empty/error/retry states.
- `audit-console-event-detail`: stored-event envelope and event payload
  presentation, structured change rendering, redaction indicators, safe JSON
  display, and missing/malformed data states.
- `audit-console-batch-result`: producer/batch lookup and derived batch status,
  counts, timestamps, integrity issues and partial-success presentation.
- `audit-console-experience`: application shell/navigation, responsive layout,
  theme, consistent state components, keyboard/focus behavior and accessible
  presentation shared by the console routes.

### Modified Capabilities

None. The accepted M3 `audit-event-query`, `audit-batch-result`,
`audit-api-authentication` and M2 capabilities are unchanged. M4 consumes
their existing contract and does not modify canonical OpenAPI or event schemas.

## Impact

- **Code:** `apps/console` only for application behavior: auth/session, API
  client/types, explorer, detail, batch, shell/components, styling, tests and
  test configuration. `apps/api` and `packages/contracts` are not modified;
  the console/OpenAPI parity test lives in `apps/console`.
- **Infrastructure:** `infra/keycloak/audit-dev-realm.json` gains the
  development-only `audit-console` client and redirect/web-origin entries; no
  production realm or credential is added. The console continues on
  `127.0.0.1:5174`; no unrelated container or port is touched.
- **Configuration:** `apps/console/.env.example` uses the documented
  development Keycloak URL/realm/client and a same-origin API base. Production
  values remain operations-owned and placeholders; no secret is committed.
- **Dependencies:** implementation may add exact-pinned development-only
  tooling for browser E2E and accessibility checks (for example Playwright and
  an axe integration) and a YAML parser for the contract-parity test. No new
  runtime dependency is expected beyond the existing React, Vite, Tailwind and
  `keycloak-js` stack.
- **Contracts:** no canonical contract edits. The console request parameter
  set equals the 20-parameter `/v1/events` OpenAPI set, with no extra parameter
  names; `actorIdentifier` is removed and must never be sent.
- **Documentation:** synchronize `docs/development.md`, `docs/security.md`,
  `docs/api.md`, `docs/decision-register.md`, `docs/README.md`,
  `infra/README.md` and the M4 evidence/acceptance record during
  implementation.
- **ADRs:** all 12 remain **Proposed**; no status changes.
- **Out of scope:** production Keycloak/OIDC configuration (O7), production
  authorization/scoping (O1), read auditing (O2), HMAC identifier
  storage/search (T5), production numeric values (T9), archive search (T3),
  REST ingestion (T4), exports/saved queries, batch list endpoints, write or
  delete operations, real Keycloak event capture, and M5 end-to-end acceptance.

## Acceptance traceability

M4 demonstrates the user-facing read side of the MVP acceptance criteria in the
development/synthetic environment: AC-01 (stored event detail), AC-06
(redaction presentation), AC-08 (batch status/outcome read side), AC-09 (event
ordering/cursor traversal), AC-11 (Keycloak 401/403/200 in the browser) and
AC-12 (simulated LOGIN/LOGOUT and identifier-search absence). It does not claim
to complete AC-01–AC-16 as a milestone; the remaining criteria and the full
end-to-end acceptance remain M5. AC-13/AC-14 are operational API concerns,
AC-15 is the demo environment and AC-16 is ingestion backpressure, none of which
is re-implemented by the console.
