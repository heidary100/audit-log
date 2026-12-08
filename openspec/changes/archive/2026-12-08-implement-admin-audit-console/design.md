# Design: Implement the Admin Audit Console (M4)

## Context

See `proposal.md` for motivation. The accepted M3 baseline is:

- `docs/schemas/openapi.v1.yaml`: read-only `GET /v1/events`,
  `GET /v1/events/{eventId}` and
  `GET /v1/producers/{producerId}/batches/{batchId}` with Keycloak bearer
  authentication.
- `docs/schemas/event.v1.schema.json`: canonical event with
  `batch.batchId`/`sequence`/`total`, `entity.label` (not `name`), optional
  `error.message`, and non-searchable `actor.identifier`.
- M3 authentication: issuer `http://127.0.0.1:8180/realms/audit-dev`,
  audience `audit-service`, realm role `audit.read`, `typ=Bearer`; production
  startup fails closed while O1 is open.
- `apps/console`: React 19.3.1, Vite 8.4.1, TypeScript 6.0.3 strict,
  Tailwind 4.3.5, `keycloak-js` 26.2.5, `react-router-dom` 7.18.7, Vitest
  5.1.2 and Testing Library. Existing shell, theme, states and API client are
  scaffolds.
- The M3 API has no CORS support. Vite proxies `/v1` and `/health` to
  `127.0.0.1:3100`.
- The development Keycloak realm has only `audit-service`
  (`standardFlowEnabled: false`) and synthetic users; no browser console
  client exists.
- A local pre-M4 console coverage measurement is imported-only (19 files;
  78.15% statements, 67% branches, 75.29% functions, 81.65% lines). No
  coverage report is committed. It omits unimported production files such as
  `main.tsx`, `App.tsx`, `AuthGate.tsx` and several routes. A full-source
  baseline must be measured after configuring coverage; those percentages are
  not a full-source baseline.
- `keycloak-js@26.2.5` facts relevant to this design: the adapter supports
  `logoutMethod: 'POST'` in init/logout options and submits a top-level form
  containing `id_token_hint`, `client_id` and `post_logout_redirect_uri`; its
  public logout options do not expose OIDC logout `state`. `createCallbackStorage()`
  primarily uses localStorage (`kc-callback-*`), storing state, nonce, redirect
  URI, PKCE verifier and login metadata; records expire after one hour and are
  consumed/removed on get. If localStorage is unavailable it falls back to
  JS-accessible cookies with 60-minute expiry and no explicit
  Secure/HttpOnly/SameSite/path attributes. Because no `Path` is set, a
  nested-route login can write a path-scoped cookie unreadable at
  `/auth/callback`; M4 handles that fallback explicitly (root-start or
  fail-closed). Storage is same-origin JavaScript-readable and shared across
  tabs. `checkLoginIframe` defaults to
  true; `silentCheckSsoFallback` defaults to true. The OIDC `redirect_uri` is
  the exact absolute `/auth/callback` URI with no query state; only the
  separately stored post-login path is path-only.

## Goals / Non-Goals

**Goals:**

- Deliver the M4 read-only console against the accepted M3 contract.
- Remove the stale `actorIdentifier` client parameter and enforce the exact
  20-parameter OpenAPI set with a contract-parity test.
- Make browser authentication/session/logout behavior safe and testable.
- Make URL state, cursor pagination and stale-request handling deterministic.
- Present event payloads and batch integrity data safely and accessibly.
- Define a test strategy covering unit, component, API integration, browser
  E2E and accessibility, with a reproducible full-source coverage baseline.

**Non-Goals:**

- No backend endpoint, response schema, event schema or auth-policy change.
- No production Keycloak realm/client, production authorization/scoping,
  read auditing, HMAC identifier storage/search or production numeric values.
- No batch-list endpoint, stored batch summary, export, saved queries,
  editing/deleting or REST ingestion.
- No console runtime access to PostgreSQL or RabbitMQ.
- No production deployment or production-readiness claim.

## Security and privacy implications

- **Browser/public-client boundary:** the console is a public Keycloak client
  using Authorization Code + PKCE S256, not a confidential client. It owns no
  client secret.
- **Tokens and login return:** access and refresh tokens stay in memory. The
  ID token also stays in memory except during the top-level form-POST logout,
  where it is transiently placed in the request body. Tokens are never written
  to localStorage, sessionStorage, URLs, logs or telemetry. Transient `kc-callback-*` OIDC/PKCE state may use browser storage
  (localStorage, cookie fallback), contains no tokens and expires within one
  hour. The login return URI carries only the console path; filter values and
  the cursor are never sent to Keycloak or stored in the callback entry. Filter
  state is therefore not preserved across a full sign-in redirect.
- **Logout:** use a custom top-level HTML form POST to the trusted discovery
  `end_session_endpoint`. The adapter supports POST and would send
  `id_token_hint`/`client_id`/`post_logout_redirect_uri`, but its public options
  expose no OIDC logout `state`; the one-time-state custom form is an
  intentional extension for validation, not a workaround. Keep the app-owned
  suppression/logout-pending marker separate from the adapter's
  `kc-callback-*` storage. Send `id_token_hint` only in the form body,
  `post_logout_redirect_uri` for the exact registered URI, one-time state, and
  `client_id` `audit-console` (not the API audience); never log the request
  body. Test that no token
  appears in the URL, history, storage or logs; if the ID token is unavailable,
  clear local state and show sign-in without caching it.
- **API token destination:** the API base is relative/empty or a same-origin
  absolute URL. A cross-origin base is rejected before any request; requests
  use `credentials: 'omit'`. No backend CORS is added.
- **Authorization:** route protection is UX only; the API remains
  authoritative. 403 is an access-denied state; 401 starts refresh/sign-in.
  O1/O2 remain open; no product scoping or read-audit claim is made.
- **PII:** event payloads, actor identifiers, filter values, request/
  correlation IDs and cursor values are sensitive. Do not log them, send them
  to analytics/CDN/other third parties, or place tokens in URLs. Explorer
  filters may be shared in console URLs; use `Referrer-Policy: no-referrer`, a
  clear-filters action and a documented privacy note. The configured Keycloak
  IdP receives only the path-only login return, never filter/cursor state.
- **Rendering:** payloads are escaped React text/JSON, never
  `dangerouslySetInnerHTML`; `[REDACTED]` is displayed as masked data and never
  reconstructed. `actor.identifier` may be shown read-only in detail as audit
  evidence; the list uses actor type + actor ID and never uses the identifier
  as a filter/lookup.
- **Document hardening:** the console document uses CSP `default-src 'self'`,
  `script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self'
  data:`, `connect-src 'self' <configured Keycloak origin>`, `frame-src 'self'
  <configured Keycloak origin>`, `frame-ancestors 'none'`, `base-uri 'self'`,
  `form-action 'self' <configured Keycloak origin>` for POST logout,
  `object-src 'none'`, plus `Referrer-Policy: no-referrer`,
  `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and HSTS. The
  `/silent-check-sso.html` response is path-scoped to `frame-ancestors 'self'`
  with `X-Frame-Options: SAMEORIGIN` (or omitted), while the console document
  uses `X-Frame-Options: DENY`. It loads an external same-origin
  `/silent-check-sso.js` so `script-src 'self'` is sufficient. `style-src
  'unsafe-inline'` is retained only if React/HTML inline `style` attributes
  remain; CSSOM property assignment such as `documentElement.style.colorScheme`
  is not blocked by CSP and is not a justification. Prefer removing the
  allowance if no inline style attributes remain. `img-src data:` is retained
  only for Vite-inlined local assets. Both allowances are explicit D-M4-15
  trade-offs, not general third-party allowances. The Keycloak origin is the single configured issuer origin,
  never a wildcard. The production gateway owns these headers; the dev server
  uses a separate documented HMR-compatible policy. The policy builder is unit
  tested; actual production gateway header/log verification is operations-owned
  unless a reference gateway fixture is added.
- **Dependencies:** Playwright/axe/YAML are development-only, exact-pinned and
  lockfile/provenance reviewed. No new runtime dependency is planned.
- **Open production blockers:** O1/O2/O7/T5/T9/T1 and R-09 remain open. M4 is
  development/synthetic only.

## Decisions

### 1. Console module shape

Keep the existing React/Vite application and extend it rather than introducing
a second framework or design system.

- `src/api/`: canonical types, query serialization, typed client, error mapping,
  contract-parity test.
- `src/auth/`: Keycloak provider, session state, route gate, redirect helper,
  development-bypass guard, production configuration guard.
- `src/features/events/`: filters, URL state, query hook, table, detail
  sections, JSON view, redaction presentation.
- `src/features/batches/`: lookup form, result summary, status/counts/
  integrity presentation.
- `src/components/`: existing shell, states and UI primitives, extended with
  form controls and accessible disclosure/dialog primitives.
- `src/lib/`: URL/query serialization, validation, date/number formatting,
  safe JSON helpers.

No global state library or data-fetching library is added. React state plus
small first-party hooks are sufficient for a read-only, URL-driven console;
this avoids a runtime dependency and makes abort/stale-response behavior
explicit.

### 2. Same-origin API access and token destination

`getApiBaseUrl()` defaults to an empty base URL so the browser requests
relative `/v1/...` paths. The Vite proxy forwards them to `127.0.0.1:3100`.
`VITE_API_BASE_URL` remains an optional deployment override only when it is
relative or resolves to the exact console origin. A cross-origin absolute base
is a sanitized configuration error before any request. The client uses
`credentials: 'omit'`; the API is authenticated only by the bearer header.

This avoids backend CORS. A future absolute-origin deployment must use a
same-origin reverse proxy or a separately approved CORS policy; M4 does not
widen the API boundary.

### 3. Development Keycloak browser client

Add one development-only public client to `infra/keycloak/audit-dev-realm.json`:

- `clientId: audit-console`
- public client; `bearerOnly: false`; standard flow enabled; implicit flow,
  direct access grants and service accounts disabled; no `offline_access`
  optional scope
- PKCE S256
- valid redirect URI `http://127.0.0.1:5174/auth/callback`
- valid redirect URI `http://127.0.0.1:5174/silent-check-sso.html` (required by
  Keycloak for the silent-check authorize iframe)
- valid post-logout redirect URI `http://127.0.0.1:5174/` in Keycloak's
  separate post-logout redirect list (exact, no wildcard)
- web origin `http://127.0.0.1:5174`
- default scopes appropriate for the console (`profile`, `roles`, `basic`,
  `web-origins`, `acr`)
- audience mapper adding `audit-service` to the access token

The existing `audit-service` client remains the API/audience client. Synthetic
users keep `audit.read` or no role. All values remain development-only; O7
production naming/client/claim placement stays open.

`--import-realm` only imports when the realm does not exist, so the console
client must also be applied idempotently to an existing running development
realm via an operator-run `kcadm` create/update (or an owner-approved fresh
container/realm). The Keycloak service has no persistent volume; no production
data or named-volume deletion occurs. A fresh dev container/realm discards only
synthetic development realm state.

### 4. Authentication and session lifecycle

- Initialize `keycloak-js` with `onLoad: 'check-sso'`,
  `checkLoginIframe: false`, `silentCheckSsoFallback: false`,
  `silentCheckSsoRedirectUri` pointing at a same-origin
  `/silent-check-sso.html`, `redirectUri` exactly
  `http://127.0.0.1:5174/auth/callback`, `pkceMethod: 'S256'`,
  `responseMode: 'fragment'` and `enableLogging: false`. Every `login()` call
  passes the same explicit `redirectUri`; never rely on the adapter's
  `location.href` default. The default adapter `logout()` is redirect-based;
  its optional POST mode sends `id_token_hint`/`client_id`/
  `post_logout_redirect_uri` but has no logout state or app-level exact
  issuer/origin check, so M4 does not use it for RP-initiated logout.
- Initialize Keycloak once before router initialization or in a dedicated
  `/auth/callback` bootstrap route, with a single-flight guard for React 19
  StrictMode double effects and a cryptographically random app-owned one-time
  callback marker for replay detection, separate from adapter-owned
  `kc-callback-*` storage, with a 10-minute TTL and cleanup on
  success/failure/cancellation/timeout. Ignore stale init results; test
  double-init, replay and invalid-state fallback in the fake-Keycloak suite.
- Silent SSO is opportunistic. `/silent-check-sso.html` loads an external
  same-origin `/silent-check-sso.js` that calls
  `parent.postMessage(location.href, location.origin)` exactly; a `'*'` target
  is forbidden. It is served with `frame-ancestors 'self'` (console origin) so
  it can be framed only by the console. The console CSP allows the configured
  Keycloak origin in `frame-src` for the silent/third-party-cookie iframe. The
  adapter's 10 s `messageReceiveTimeout` applies to the third-party-cookie
  check, not to `#checkSsoSilently`, which has no internal timeout. The
  console therefore wraps the whole `init()` in an independent app-level
  timeout (development default 15 s; final value T9), handles early rejection
  separately, and on timeout sets a terminal init-aborted state and
  discards/neutralizes the adapter instance. Any late `init()` result,
  `onAuthSuccess`/other auth event or token assignment from the aborted
  instance is ignored, its tokens are cleared, and it is never adopted into
  app session state; the console clears app-owned pending state and shows the
  in-app sign-in screen. It must not render audit data or issue an
  authenticated API request after timeout. A test delivers a silent-check
  callback after the timeout and asserts no authenticated session or audit
  data. The hidden iframe/listener residual is documented because the adapter
  exposes no public removal API. If the tab-scoped silent-SSO suppression flag is set,
  initialization must not use `check-sso`/silent check/`doLogin(false)`; it
  shows the sign-in screen and clears the flag only after successful explicit
  authentication, not on a failed/cancelled login attempt. Suppression mode
  still initializes Keycloak (so `login()` works) with `checkLoginIframe:
  false` but omits `onLoad`, `check-sso`, `silentCheckSsoRedirectUri` and the
  3p-cookie/silent machinery; it does not skip `init()`. Explicit sign-in remains available and is tested
  with silent SSO blocked and after a reload.
- OIDC transaction material — PKCE code verifier, `state`, `nonce`, redirect
  URI and login metadata — is security-sensitive even though it is not an
  access/refresh token. `keycloak-js@26.2.5` primarily stores it in localStorage
  and falls back to JS-accessible cookies when localStorage is unavailable; the
  record is one-hour, one-time and shared same-origin/cross-tab. M4 does not add
  a second app-managed PKCE/OIDC-state store; the app-owned replay marker and
  path store are not adapter transaction storage. M4 does not claim tab-scoped
  adapter storage. Option A accepts this adapter-owned residual, recommended
  subject to owner
  approval; Option B is an alternative OIDC client/maintained fork. Expiry is
  logical, physical cleanup is lazy on the next callback-storage operation, and
  cancellation/timeout cleanup is not provided by the adapter under Option A;
  an Option A-only app startup purge of expired `kc-callback-*` entries may be
  used, explicitly coupled to the adapter key/expiry format. Transaction
  material is never logged, sent to analytics, or mixed with event filters,
  cursor or pagination values. Access, refresh and ID tokens remain memory-only,
  except the ID token is transiently present in the top-level form-POST logout
  body (never stored, logged or placed in a URL).
- Sign-in uses the exact absolute pre-registered redirect URI
  `http://127.0.0.1:5174/auth/callback`, passed explicitly to init/login. The
  console preserves only a root-relative internal return path (single leading
  `/`); absolute same-origin URLs and schemes are rejected. After resolution,
  `new URL(value, origin)` must retain the console origin and HTTP(S), and
  encoded slash/backslash (`%2f`, `%5c`) or post-normalization separators are
  rejected; fall back to `/events`.
  The path is stored in an app-owned, tab-scoped store with a 10-minute TTL;
  startup cleanup removes only expired/abandoned entries after the current
  transaction, with removal on failure, cancellation and successful use,
  separate from `keycloak-js` callback storage. It strips
  filter/ordering/page-size/cursor query state. After callback it restores
  that path only. The authorization `code`/`state` parameters are removed from
  the address bar/current history entry after processing (success or error).
- Logout uses a custom top-level HTML form POST to the trusted
  `end_session_endpoint`, not `keycloak.logout()`. This is an intentional
  one-time-state extension of the adapter's POST capability (the adapter has no
  logout `state`), not a workaround. The console fetches and validates
  `/.well-known/openid-configuration` itself; the endpoint
  issuer/origin must match the configured Keycloak issuer (HTTPS; loopback HTTP
  only in development), and the redirect must exactly match the pre-registered
  post-logout URI `http://127.0.0.1:5174/`. The development discovery endpoint
  must be CORS-readable or proxied same-origin; production must use a
  same-origin discovery proxy or an approved CORS policy. Before clearing app
  state, read the
  in-memory ID token into the one-shot form field; set a tab-scoped
  silent-SSO suppression/logout-pending marker **before** submitting, separate
  from the adapter-owned `kc-callback-*` storage;
  then clear access/refresh tokens, app session and fetched data; submit the
  form with `id_token_hint`, `post_logout_redirect_uri`, one-time
  cryptographically random `state` (`crypto.randomUUID`/`getRandomValues`),
  and the OIDC `client_id` `audit-console` (not the API audience). The `/`
  return handler runs as a pre-init bootstrap guard/flag consumed by `init()`
  before Keycloak/silent check (not only an `AuthGate` render branch),
  validates the one-time state, removes `?state=…` with replace navigation,
  and never caches the ID token. Missing/mismatched/reused/expired state keeps
  the suppression flag set and shows sign-in. The one-shot form field remains
  until `form.submit()` is initiated, then is removed on unload/completion; it
  is never removed before the POST body captures `id_token_hint`. Logout state
  has a 10-minute TTL; startup cleanup removes only expired/abandoned entries
  after the current transaction, and state is cleared on failure, cancellation
  and successful use. Pre-submit discovery/endpoint validation failures clear
  local session/data, remove the one-shot field, show a sanitized error and
  set the suppression flag; after a top-level submit the console cannot observe
  a
  network/Keycloak failure, so the pre-submit marker is the control and the
  unobservable post-submit failure remains a documented residual. Discovery
  fetch has a 10-second development timeout (T9 final). The 10-minute app
  state TTLs and 60-second retry display cap are development defaults pending
  T9 finalization. If the ID token is
  unavailable, clear local state, set the suppression flag and show sign-in;
  do not call the endpoint without `id_token_hint`. The ID token remains in
  the POST body, so no request-body logging is permitted; browser
  devtools/proxies may observe it. If app-owned `sessionStorage` access throws,
  fail closed to `/events`/sign-in and test the exception path; the suppression
  flag cannot persist across a later reload without storage, so disable silent
  SSO for the tab lifetime where possible and record the residual.
- Refresh proactively before expiry and coalesce concurrent refreshes. A 401
  arriving while refresh is in flight waits for the refresh and retries once;
  only a remaining 401 starts sign-in. A refresh failure clears the session and
  starts sign-in with the current path preserved; filter/ordering/page-size/
  cursor query state is not restored.
- The development bypass is active only when the effective build target is not
  production, `import.meta.env.DEV === true`, and
  `VITE_AUTH_DISABLED === 'true'`. It is UI-only, sends no token, is labelled
  at every viewport width, and cannot authorize API data. With bypass active,
  a 401 shows an explicit "bypass cannot authenticate API requests" state and
  does not auto-invoke sign-in or loop.
- The Vite build SHALL fail when `command === 'build'` unless
  `VITE_BUILD_TARGET=production`. The effective production predicate is
  `VITE_BUILD_TARGET === 'production'`; `import.meta.env.PROD` is a secondary
  assertion only. A production-target build rejects the dev realm `audit-dev`,
  dev client `audit-console`, `example-invalid`/placeholder values,
  loopback/localhost or non-HTTPS Keycloak URLs and the bypass flag, showing a
  sanitized configuration error (loopback HTTP is development-only). This closes the `NODE_ENV=development vite build`
  hole; a post-build scan is defense-in-depth, not the primary control.
- `onAuthLogout` is not relied on with `checkLoginIframe: false`; cross-tab
  sign-out is detected on the next refresh/401 and returns to sign-in.
- Before logout navigation, clear rendered audit data synchronously. On
  `pageshow` with `event.persisted` and on every `popstate` representing
  browser Back/Forward (except an explicitly suppressed self-initiated
  replace), always force a fresh session validation and clear rendered audit
  data before restoring the view, even if the in-memory session still looks
  authenticated; do not use `event.isTrusted` as the discriminator. Test
  same-tab Back, cross-tab sign-out/Back and bfcache restore. The console
  document is served with `Cache-Control: no-store`.
- Route protection is UX, not authorization. Every request sends the bearer
  token; the API is authoritative. 403 is access-denied and does not sign out
  or retry automatically.

### 5. URL and browser-history query state

Use React Router's `useSearchParams` for ordinary filters, ordering and page
size. The signed pagination cursor lives in the current browser-history entry's
`history.state`; it is **not** placed in the console document URL, address bar
or browser history URL. It is sent only as the `cursor` query parameter on the
same-origin `/v1/events` API request.

| UI control | API parameter | Storage / validation |
|---|---|---|
| Occurred from / to | `from`, `to` | URL; RFC 3339 timestamp; lower ≤ upper |
| Received from / to | `receivedFrom`, `receivedTo` | URL; RFC 3339 timestamp; lower ≤ upper |
| Category | `category` | URL; `ENTITY`, `AUTHENTICATION` |
| Action | `action` | URL; `CREATE`, `UPDATE`, `DELETE`, `LOGIN`, `LOGOUT` |
| Outcome | `outcome` | URL; `SUCCESS`, `FAILURE` |
| Producer | `producerId` | URL; canonical producer pattern |
| Source product | `sourceProduct` | URL; canonical product pattern |
| Source environment | `sourceEnvironment` | URL; `production`, `staging`, `development` |
| Actor type | `actorType` | URL; `USER`, `SERVICE`, `UNRESOLVED` |
| Actor ID | `actorId` | URL; non-empty, ≤255 characters |
| Entity type | `entityType` | URL; canonical entity-type pattern |
| Entity ID | `entityId` | URL; non-empty, ≤255 characters |
| Batch ID | `batchId` | URL; canonical lowercase UUID |
| Request ID | `requestId` | URL; non-empty, ≤128 characters |
| Correlation ID | `correlationId` | URL; non-empty, ≤128 characters |
| Ordering | `order` | URL; `occurredAt.desc` (default), `receivedAt.asc` |
| Page size | `limit` | URL; integer 1–200; UI presets 25/50/100/200 |
| Pagination cursor | `cursor` | `history.state`; sent only as the `/v1/events` API query parameter; opaque value, ≤512 characters |

The set of supported filter/order/limit names equals the corresponding OpenAPI
parameters; no `actorIdentifier` control or parameter exists. Unknown URL
parameters are ignored and never forwarded. A valid non-preset URL limit (for
example 37) is preserved and sent exactly; an invalid limit is rejected
locally. The default page size is 50; the maximum is verified against the
canonical OpenAPI schema, not assumed. The `receivedAt.asc` label includes the
normative note: “newest events appear after the ingestion visibility lag; this
ordering is not real-time” (docs/api.md §4; ADR-0004).

The initial page has no cursor. "Next" pushes a new history entry carrying the
returned `nextCursor` in `history.state`; browser Back restores the preceding
entry and its cursor; Forward restores the later one. There is no independent
cursor stack. Direct navigation without a history-state cursor starts at the
first page. The console never parses, decodes or displays a cursor. Signed
cursors provide integrity, not confidentiality; the API query may still be
observable in browser devtools or an uninspected proxy.

Any filter, ordering or page-size change clears the history-state cursor and
starts at the first page. A filter URL opened in a new tab or new navigation
starts at the first page because no cursor is in its history state; reloading
the same history entry restores that entry's `history.state` cursor and page.
The UI provides a "First page" action and clear-filters action, which reset the
cursor. Cursor navigation uses React Router's state-aware navigation or merges
the existing `history.state` so the router's own keys are not clobbered. No
total count or page number is invented.

Browser-local datetime inputs are converted to RFC 3339 UTC; display is local
with the exact UTC value available. A nonexistent local time (spring-forward
gap) is rejected with an inline error; an ambiguous local time (fall-back
overlap) uses the earlier occurrence and displays the resolved UTC value.

Because actor/entity/request/correlation filter values and cursors can be
sensitive, application logs, analytics, telemetry and third-party requests
must never contain filter values, cursors or logout state. Gateway access logs
for the console document (including the post-logout `/` return),
`/auth/callback`, `/silent-check-sso.html` and `/v1/events` must redact query
strings. Documentation warns that shared filter URLs may contain sensitive
identifiers.

### 6. Query execution and stale-response handling

A small `useEventQuery` hook owns:

- AbortController per request; abort on unmount, route change or a newer query.
- A request identity derived from the serialized filters/order/limit **and**
  the cursor/history-entry key; responses that do not match the current
  identity are ignored.
- A client request timeout with a 15-second development default (T9 final) and
  a visible cancel/retry path; a request that never settles does not spin
  forever.
- Loading/error/empty/success state per route.
- `nextCursor` captured from the current response only.
- No cross-query caching that could show another filter's data as current.

The API client keeps its typed error mapping (401, 403, 404, 400, 429, network,
5xx) and RFC 9457 parsing. It parses a valid integer `Retry-After` header into
the typed `RateLimitedError`; the shared rate-limit state displays a bounded
retry window capped at 60 seconds and falls back to manual retry without an
unbounded timer when the header is absent or absurd. A 400
cursor/filter error is shown with a restart action; 401 delegates to auth; 403
delegates to the authorization-denied state.

### 7. Event detail and safe payload rendering

- Validate the route `eventId` as a canonical lowercase UUID before calling the
  API. Malformed IDs get a local invalid-identifier state.
- Render envelope fields outside the event; render public `eventId`, not the
  internal row id. Present a classification header with `schemaVersion`,
  `source.product`, `source.environment`, `category`, `action` and `outcome`;
  unknown enum values use a neutral fallback and `PARTIAL` is not an event
  outcome.
- Present actor, entity, error, context, metadata and batch fields when
  present. Use `entity.label` for the optional display label, not a `name`
  property. `error.message` is optional; show the code without inventing a
  message. Distinguish absent from null.
- Format timestamps with `Intl` in local time, preserve the exact stored string
  in the `dateTime`/title/detail, and never fabricate a timezone.
- Render `change.before`, `change.after` and `change.attempted` in a structured
  JSON-safe viewer. Nested objects/arrays are expandable; values are rendered as
  React text nodes, never HTML.
- Highlight `[REDACTED]` values and list every `redactedPaths` entry. Do not
  attempt value scanning, reconstruction or original-value lookup.
- Show a returned `actor.identifier` only as read-only audit evidence; do not
  make it searchable, linked or a filter. The list uses actor type + actor ID.
- If `event.batch` is present, link to the batch route using `producerId` and
  `batch.batchId` (not `batch.id`).
- No `dangerouslySetInnerHTML`, no payload logging, no analytics.
- Treat missing/unexpected JSON-safe shapes as explicit fallback states; a 429
  uses the shared rate-limit state.

### 8. Batch lookup and presentation

Use a shareable route such as `/batches/:producerId/:batchId` plus a lookup form
on `/batches`. Validate the producer pattern and batch UUID locally, then call
the existing derived endpoint. Do not add a batch list or summary endpoint.

The view maps the API fields directly:

- status: `IN_PROGRESS`, `INCOMPLETE`, `COMPLETE`, `INTEGRITY_ERROR`; unknown
  values use a neutral raw-value fallback;
- counts: declared/observed/succeeded/failed/missing; only declaredTotal and
  missingCount are nullable, while observed/succeeded/failed are non-null
  integers (unexpected nulls use a safe fallback); the
  `succeededCount + failedCount = observedCount` partition invariant applies to
  every status. `IN_PROGRESS`/`INCOMPLETE` require non-null declaredTotal,
  missingCount ≥1, null outcome and empty integrity issues;
  `INTEGRITY_ERROR` requires null outcome and at least one issue; `COMPLETE`
  requires non-null declaredTotal, missingCount 0, non-null outcome and empty
  integrity issues;
- overall outcome: shown only for `COMPLETE` (`SUCCESS`, `PARTIAL`, `FAILURE`);
  unknown values use a neutral raw-value fallback;
- integrity issues: code, count, optional detail in API order; unknown codes
  use a neutral raw-value fallback;
- timestamps: first/last occurred and received, with explicit null handling.

`IN_PROGRESS` and `INCOMPLETE` are never presented as successful completion.
`INTEGRITY_ERROR` says the normal outcome is suppressed by integrity issues,
not merely pending. No rejection payload, hash, broker identity or internal id
is displayed.

### 9. Shell, responsive behavior and accessibility

Retain the existing shell, tokens, light/dark theme, state components and
`Button`/`Badge` primitives. Add:

- semantic form controls with labels, fieldsets/legends, inline errors linked
  with `aria-describedby`;
- a filter panel that is a normal section on desktop and an accessible
  disclosure/drawer on narrow screens (focus moves in, Escape closes, focus
  returns);
- a semantic event table with caption, column scopes, keyboard event links and
  horizontal scrolling at narrow widths;
- text-plus-color status badges, visible focus, skip link, logical tab order,
  `aria-live` loading/status announcements;
- consistent loading, empty, error/retry, 429, 403 and 404 states;
- no color-only meaning; target WCAG 2.2 AA contrast and keyboard behavior.

The theme persists only an explicit user choice. A system-preference fallback
is applied without being written as an explicit stored choice. The
development-authentication label remains visible at every viewport width. No
unrelated design system is introduced.

### 10. Contract guard and removed identifier search

Remove `actorIdentifier` from the console `ListEventsParams` type and any
serialization path. Add a console contract test that reads the canonical
`docs/schemas/openapi.v1.yaml` (YAML parser as an exact-pinned dev dependency)
and asserts:

- `/v1/events` has no `actorIdentifier` parameter;
- the console's supported parameter set equals all 20 OpenAPI query parameters;
- the console's request serializer emits only that set.

The test reads the canonical files; it does not create a second editable
contract. It also asserts canonical type fixtures for `batch.batchId`,
`entity.label`, optional `error.message` and unknown-enum tolerance, plus
`limit` minimum/maximum/integer/default 50, `cursor` minLength 1/maxLength 512,
the enum arrays, patterns for
`producerId`/`uuid`/`timestamp`/`product`/`entityType`, min/max lengths for
`actorId`/`entityId`/`traceRef`, and path-parameter constraints for
`eventId`/`batchId`/`producerId`.

### 11. Test and quality strategy

- **Unit tests:** query serialization/validation, URL state, date/number
  formatting, safe JSON rendering, redaction path presentation, batch
  status/count/outcome/integrity mapping including unknown values, auth
  configuration/production guards, auth-bypass behavior, retry-header parsing.
- **Component tests:** filter form, active-filter chips, list states, table
  semantics/keyboard, detail canonical fields/change/redaction/missing data,
  batch statuses/integrity issues, shell/navigation/theme, authorization-denied
  and rate-limited states.
- **API-integration tests:** run the typed client against the real M3 API in
  the development environment for success, 400, 401, 403, 404 and 429 paths
  where practical; otherwise use a contract-faithful mock and keep the real
  path in browser E2E.
- **Browser E2E:** exact-pinned Playwright against `127.0.0.1:5174`, API
  `:3100`, Keycloak `:8180` and the ingestion consumer; real synthetic users
  (`audit-reader`, `audit-no-role`); no direct database access from the
  console. Seed event/batch fixtures through the existing M2 RabbitMQ test
  producer (`audit-producer-dev` / `admin-console-dev`), not a new API. Use
  unique `batchId`, `eventId`, `requestId` and `correlationId` under the fixed
  development producer; do not invent new producer identities.
- **E2E prerequisites:** install the pinned Playwright browser binaries; start
  PostgreSQL, RabbitMQ, API, Keycloak, console and the ingestion consumer;
  verify actual API throttling separately in the API/integration path; keep
  the normal browser suite's request rate below the dev throttle (or raise the
  threshold above the suite rate) and use a dedicated low-limit instance or
  Playwright route interception (with/without `Retry-After`) for deterministic
  UI 429 handling; health-gate services with
  Playwright `webServer`/baseURL; build deterministic batch fixtures including
  duplicate-sequence integrity data. Never disable a production throttle.
- **E2E test harness boundary:** the fixture publisher lives only in isolated
  server-side test infrastructure, outside `apps/console/src` and outside the
  browser bundle, reuses the M2 test helper, and keeps broker credentials out
  of Vite/build inputs and the browser. Build the console and scan `dist` for
  `pg`, `amqplib`, `amqp://` and broker credential markers; assert no
  harness/broker/database module is imported by `src`.
- **Accessibility:** axe checks on explorer, detail and batch routes in E2E,
  including both themes and desktop/narrow viewports; a manual keyboard/focus/
  contrast checklist; component tests assert labels, roles, live regions and
  table semantics.
- **Coverage:** configure coverage to include all first-party
  `src/**/*.{ts,tsx}`, excluding tests, setup and `*.d.ts`; measure the
  full-source baseline in task 1.5. The 100% per-file threshold is the
  owner-approved D-M4-01 gate. The backend 100% gate is unchanged; no backend
  threshold, exclusion or behavior may be weakened.
- **Determinism:** E2E uses the fixed development producer with unique
  batch/event/trace identifiers and filters; cursor tests assert pages, not
  total counts.

### 12. Dependencies and versions

No dependency installation occurs during specification. Implementation may add
only exact-pinned development dependencies:

- Playwright test runner and browser binaries for E2E;
- an axe integration for browser accessibility checks;
- a YAML parser for the contract-parity test (the workspace already uses
  `yaml@2.9.1` in contracts; reuse the same exact version if compatible).

No new runtime framework, state manager, data-fetching library, chart library or
design system is planned. Any additional dependency requires owner approval,
exact pinning and lockfile/provenance review; the evidence records the approved
versions and integrity data.

### 13. Documentation and rollout

During implementation, update only the console, the development Keycloak realm
fixture, console environment example and the relevant docs. Correct the stale
M3 status in `docs/api.md` during the documentation task. No Prisma migration,
backend deployment, database change or production configuration is required.
Rollback is a console revert plus the development realm fixture/import change;
no stored data is altered. An existing running development realm receives the
new client through an idempotent operator update or an owner-approved fresh
container/realm; no data or volume is deleted without approval.

## Risks / Trade-offs

| Risk | Mitigation |
|---|---|
| The API has no CORS support | Same-origin Vite proxy; reject cross-origin API bases; require a same-origin gateway; no backend CORS in M4 |
| Keycloak browser client/audience mismatch | Add an audience mapper for `audit-service`; E2E proves a real console token reaches the API |
| Logout leaks ID token in URL | Custom top-level form POST to the trusted discovery `end_session_endpoint`, exact post-logout redirect/state, test no token in URL/history/storage/logs |
| keycloak-js transient OIDC state storage | Document that `kc-callback-*` contains state/nonce/PKCE (no tokens), expires within one hour and is removed on callback; test storage keys and cleanup |
| Token expiry/refresh races | Proactive coalesced refresh; 401 waits for in-flight refresh and retries once; fake-Keycloak tests |
| Browser back/bfcache restores protected data | `Cache-Control: no-store`, `pageshow`/`popstate` session re-check, clear data on sign-out, Playwright back test |
| Console document lacks security headers | Define CSP/framing/referrer/nosniff/no-store/HSTS in design; configure dev headers and require production gateway; E2E header assertions |
| Payload/redaction UI exposes sensitive values | API-redacted data only, escaped text, no HTML injection, no payload logging, `[REDACTED]` presentation, actor identifier policy |
| URL filter state contains PII | `no-referrer`, no third-party resources, clear-filters action, documentation privacy note, owner decision D-M4-14 |
| E2E data seeding crosses the console boundary | Harness outside `src`/bundle, M2 RabbitMQ helper, no broker credentials in Vite inputs, bundle scan |
| E2E environment is incomplete | Explicit browser/consumer/throttle/health/webServer/baseURL/fixture prerequisites in tasks |
| Accessibility regressions in dynamic states | Semantic primitives from first implementation, Playwright viewport/theme/axe checks, manual checklist |
| Frontend coverage baseline is misleading | Full-source include/exclude configuration, remeasure in task 1.5, per-file gate, no ignores |
| Production values/realm remain open | Development fixtures labelled, production guards fail closed, no production-readiness claim; O1/O2/O7/T5/T9 stay open |
| Browser dependencies expand supply-chain surface | Exact pins, dev-only dependencies, lockfile/provenance review, no runtime addition without approval |

## Migration Plan

1. Add the development-only `audit-console` Keycloak client and apply it
   idempotently to fresh/existing dev realms; confirm an `audit-service`
   audience token with `audit.read` and a custom form-POST logout round-trip.
2. Switch the console dev configuration to same-origin `/v1` through the Vite
   proxy; reject cross-origin API bases.
3. Add auth/session, contract types/parity test, explorer, detail and batch
   routes behind the existing auth gate.
4. Add tests and E2E fixtures; run against real development PostgreSQL, API,
   Keycloak and ingestion consumer.
5. Update docs and evidence; independent QA/security review; owner acceptance.
6. Rollback: revert console/realm-fixture changes; no database or backend
   migration to undo.

## Owner decisions required before implementation

These are not silently resolved by this design. Recommendations are recorded so
the owner can approve or change them.

| ID | Decision | Recommendation | Why it matters |
|---|---|---|---|
| D-M4-01 | Console coverage threshold and full-source baseline | 100% statements/branches/functions/lines globally and per first-party production source file under `src` after configuring full-source include; measure in task 1.5 | The local pre-M4 78.15/67/75.29/81.65 measurement (no committed report) is imported-only (19 files), not a full-source baseline; backend parity is 100% |
| D-M4-02 | Browser E2E tooling and dependency approval | Exact-pinned Playwright + axe, dev-only, plus browser binaries | Required for browser/E2E/accessibility checks; adds supply-chain surface |
| D-M4-03 | Timestamp input/display and DST | Use `America/New_York` for deterministic tests: 2026-03-08 02:30 is a nonexistent gap (reject), 2026-11-01 01:30 is ambiguous and resolves to the earlier occurrence 05:30Z; send RFC 3339 UTC, display local plus exact UTC | Makes DST behavior reproducible in Vitest/Playwright |
| D-M4-04 | Cursor/history navigation | Cursor only in `history.state`; Next pushes a new entry, Back restores the preceding cursor, Forward the later one; no independent stack; direct navigation starts first page; reload restores the same entry's cursor; cursor sent only as `/v1/events` API query, never in console document URL/address bar/browser history URL | Signed cursors give integrity, not confidentiality; browser devtools/proxies may observe the API query |
| D-M4-05 | Filter breadth and page-size range | Expose all 20 OpenAPI event-query parameters; preset 25/50/100/200; accept any valid URL limit verified against the canonical OpenAPI maximum (200) | Maximizes contract coverage without assuming the schema maximum |
| D-M4-06 | Batch entry point | Manual producer/batch lookup plus event-detail link; no batch list | API has no batch list; avoids a new backend endpoint |
| D-M4-07 | Keycloak client and logout endpoints | `audit-console`; exact redirects `http://127.0.0.1:5174/auth/callback` and `http://127.0.0.1:5174/silent-check-sso.html`; exact web origin `http://127.0.0.1:5174`; exact post-logout `http://127.0.0.1:5174/` in the separate post-logout list; no wildcards; audience `audit-service`; role `audit.read`; custom form POST to trusted discovery `end_session_endpoint`; production redirect/client configuration remains operations-owned (O7) and is not an M4 production claim | Needed for real browser login/silent-check/logout; no wildcard redirects; O7 production remains open |
| D-M4-08 | Same-origin routing | Vite dev proxy forwards `/v1`; production gateway serves console and proxies `/v1` on the same origin; reject cross-origin API bases; no backend CORS change | M3 has no CORS; same-origin routing must hold in both environments |
| D-M4-09 | E2E fixture source and credential boundary | Existing M2 RabbitMQ test producer (`admin-console-dev`, source `admin-console`/`development` or `staging`), harness only in isolated server-side test infrastructure, outside `src`/`dist`; console/browser never import `pg`/`amqplib`; any harness `pg` use is test-fixture/read-only verification and must not bypass M2 ingestion; broker credentials server-side; checked-in synthetic Keycloak users are development fixtures, runner credentials from untracked env/documented fixtures, never production; no new API | Preserves the read-only console boundary, avoids `PRODUCT_NOT_AUTHORIZED`, and keeps credentials out of shipped browser code |
| D-M4-10 | Accessibility target | WCAG 2.2 AA for contrast, keyboard and semantics | Makes the acceptance criteria testable |
| D-M4-11 | Production configuration behavior | Effective build target (`VITE_BUILD_TARGET=production`) rejects dev realm/client/placeholders/loopback and bypass; show sanitized configuration error; `PROD` is secondary | Prevents a production artifact from silently using development authentication under any `NODE_ENV` |
| D-M4-12 | Auto-refresh/polling | Proactive token refresh only; manual data refresh and retry; no background polling or WebSocket | Avoids surprise load and stale-data semantics; can be revisited |
| D-M4-13 | Actor identifier display | Read-only in detail as audit evidence; list uses actor type + actor ID; never searchable/linkable | Balances audit evidence with PII minimization |
| D-M4-14 | URL and access-log privacy | Filters/ordering/limit in URL, cursor only in `history.state`; `no-referrer`, clear-filters, warning; gateway access logs redact query strings for the console document (including the post-logout `/` return), `/auth/callback`, `/silent-check-sso.html` and `/v1/events`; no filters/cursor in app logs/telemetry/third parties; absolute callback URI has no query; only stored return path is path-only | Shared filter URLs may contain sensitive actor/entity/trace values; OIDC callback/cursor query strings must not reach access logs |
| D-M4-15 | Console document/gateway ownership | Production gateway owns CSP/referrer/nosniff/no-store/HSTS, same-origin `/v1` routing, path-specific framing and query-string log redaction; dev server uses a separate HMR-compatible policy; policy builder is unit-tested; console `X-Frame-Options: DENY`, silent-check `SAMEORIGIN`; `style-src 'unsafe-inline'` only if inline style attributes remain (CSSOM is not a justification); `img-src data:` only for local Vite-inlined assets; request-body logging disabled for logout; path segments (event/batch IDs) may be logged and are documented as shareable identifiers | The API headers do not protect the console document/assets; access logs/body logs must not carry tokens or sensitive query state; CSP allowances must be justified |
| D-M4-16 | OIDC transaction state | **Option A recommended; owner approval required.** Verified `keycloak-js@26.2.5` package/lock: callback state is primarily `localStorage`, not sessionStorage; the record includes state, nonce, redirect URI, PKCE verifier and login metadata; records expire after one hour and are consumed/removed on get. If localStorage is unavailable it falls back to JS-accessible cookies with a 60-minute expiry and no explicit Secure/HttpOnly/SameSite/path attributes. It is security-sensitive transaction material, not an access/refresh token; localStorage is shared same-origin/cross-tab, while the cookie fallback is subject to the no-`Path` root-start/fail-closed caveat below (nested-route login may be unreadable at `/auth/callback`). Access/refresh tokens remain memory-only; no second app-managed PKCE/OIDC-state store. Option B = alternative OIDC client/maintained fork, not a keycloak-js adapter | The adapter cannot provide tab-scoped storage; Option A is a documented residual, not a claim of tab isolation |
| D-M4-17 | Existing dev realm update | Idempotent `kcadm` client update or owner-approved fresh container/realm; never delete volumes | `--import-realm` does not update an existing running realm |
| D-M4-18 | Build-target guard | Mandatory build-time failure when `command === 'build'` and `VITE_BUILD_TARGET !== 'production'`; effective production predicate uses the build target, `PROD` only secondary; test `NODE_ENV=development vite build` with and without the target | Vite can expose `DEV=true`/`PROD=false` in a production artifact built with `NODE_ENV=development`; a post-build-only check is insufficient |
| D-M4-19 | Silent SSO / CSP policy | Silent SSO opportunistic; external `/silent-check-sso.js` with `parent.postMessage(location.href, location.origin)` (never `'*'`), path-scoped framing headers, `silentCheckSsoFallback: false`, app-level timeout >10 s (development default 15 s, T9 final) with late-result cleanup, Keycloak-origin `frame-src`/`connect-src`/`form-action`; explicit login works when silent SSO is blocked | Inline silent-check script, broad postMessage targets, or iframe framing conflict with strict CSP; silent SSO is not guaranteed by browser privacy settings |
| D-M4-20 | Login return-URI content | Fixed exact `/auth/callback`; path-only post-login restoration in tab-scoped short-lived state; filter/ordering/page-size/cursor query state is not preserved across sign-in | Prevents explorer PII/cursor from reaching Keycloak or callback storage |
| D-M4-21 | Throttle and 429 testing | Verify actual API throttling separately in the API/integration path; deterministic UI 429 handling via controlled low-limit/route interception with/without `Retry-After`; normal suite below threshold or threshold above suite rate | Separates server throttling evidence from UI handling evidence and avoids disabling or tripping throttling globally |

## D-M4-16: verified adapter transaction storage (Option A recommended)

The project pins `keycloak-js@26.2.5` in `apps/console/package.json` and
`pnpm-lock.yaml`; the installed package matches. Its callback storage is:

- primary `localStorage` (`kc-callback-*`), not sessionStorage;
- a record containing OIDC state, nonce, redirect URI, PKCE code verifier,
  login options/prompt and related login metadata;
- one-hour logical expiry, with consumed entries removed on `get()`;
- if localStorage is unavailable, a JavaScript-accessible cookie fallback with
  a 60-minute expiry and no explicit Secure/HttpOnly/SameSite/path attributes;
- the fallback sets no `Path`, so a nested-route login may be unreadable at
  `/auth/callback`; M4 detects the fallback before login and starts the flow
  from `/` with the return path stored separately, failing closed with a clear
  message if that cannot be done, and does not claim nested-route fallback
  support;
- same-origin JavaScript-readable and shared across tabs.

This is security-sensitive transaction material even though it is not an
access/refresh token. Access and refresh tokens remain memory-only. M4 does not
add a second app-managed PKCE/OIDC-state store; the separate app-owned replay
marker and path store are not adapter transaction storage. M4 must not claim
tab-scoped adapter storage.
**Option A — accept this token-free, one-time, one-hour adapter-owned state as
a documented residual — is recommended for M4, subject to owner approval.**
Option B is an alternative OIDC client or maintained fork (not a keycloak-js
adapter; its public interface cannot replace callback storage), with separate
dependency/security review. No implementation may start until the owner records
A or B.

Verification must cover normal storage/callback consumption; one-time state and
replay rejection; expired/malformed records; localStorage unavailable and
cookie fallback including nested-route path scope; concurrent login flows in
separate tabs including shared-storage/storage-full edge cases; cleanup on
success, error, cancellation and timeout; no transaction data in logs/
analytics/telemetry; missing/expired transaction state during silent SSO never
producing an authenticated session; a silent callback delivered after the
app-level timeout never producing an authenticated session or audit data; and
explicit login continuing to work if silent SSO fails.

## Open Questions

No deferrable open questions remain; the owner decisions above (D-M4-01 through
D-M4-21) must be approved before implementation, and D-M4-16 remains an explicit
owner choice between Option A (recommended) and Option B. The decisions
affecting the silent-check/CSP policy, login return URI, build target and E2E
throttle are security-relevant and are not implementation-time assumptions.
O1/O2/O7/T5/T9 and the other production blockers remain open independently.
