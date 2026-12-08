# Spec Delta: Audit Console Authentication

## Purpose

Defines how the read-only audit console authenticates users with Keycloak OIDC,
keeps the browser session safe, protects routes, and separates sign-in from
authorization-denied outcomes.

## ADDED Requirements

### Requirement: Protected console routes require Keycloak sign-in

The console SHALL authenticate users through the configured Keycloak realm
using Authorization Code flow with PKCE S256. Protected routes SHALL NOT render
audit data before authentication succeeds.

#### Scenario: Unauthenticated visitor sees sign-in

- **WHEN** a visitor opens a protected console route without an authenticated
  session
- **THEN** the console shows the in-app sign-in screen
- **AND** no audit API request carrying user data is made
- **AND** the unauthenticated first load does not enter a redirect loop

#### Scenario: Successful sign-in restores the requested route

- **WHEN** the user completes Keycloak sign-in from a protected deep link
- **THEN** the console restores the same in-app path
- **AND** supported filter, ordering, page-size and cursor query state is not
  sent to Keycloak or restored automatically
- **AND** the route renders after authentication

#### Scenario: Sign-in failure is recoverable and sanitized

- **WHEN** Keycloak rejects sign-in, is unreachable, or the redirect cannot
  complete
- **THEN** the console shows a sanitized authentication error with a retry
  action
- **AND** it does not expose tokens, claims, provider URLs or raw provider
  messages

### Requirement: Development-only authentication bypass

The console SHALL provide a development-only authentication bypass that is
active only when the build is a development build and the explicit bypass flag
is set. It SHALL be visibly labelled at all viewport widths and SHALL NOT grant
audit data access.

#### Scenario: Development bypass is visibly labelled

- **WHEN** the bypass is enabled in a development build
- **THEN** the shell and sign-in screen label it as development-only at every
  viewport width
- **AND** no bearer token is fabricated or sent

#### Scenario: Production build ignores the bypass

- **WHEN** a production build is created with the bypass environment value set
- **THEN** the console still requires Keycloak authentication
- **AND** protected content is not shown as a synthetic user
- **AND** the bypass flag cannot select a development authentication path

#### Scenario: Bypass is off by default

- **WHEN** the bypass environment value is absent or not the exact enabled
  value
- **THEN** Keycloak authentication is required

#### Scenario: Bypass cannot authorize API data

- **WHEN** the bypass is active and a protected data route calls the API
- **THEN** the console explains that the bypass provides no bearer token and
  the API request is unauthorized
- **AND** it does not repeatedly invoke sign-in or retry the same 401 in a loop

### Requirement: In-memory session and token lifecycle

The console SHALL keep access, refresh and ID tokens in memory, refresh the
access token proactively with coalesced refresh attempts, and re-authenticate
when refresh fails. It SHALL NOT write tokens to local storage, session
storage, URLs or logs.

#### Scenario: Token refresh succeeds

- **WHEN** the access token approaches expiry or a request needs a fresh token
- **THEN** the console refreshes it without interrupting the current view
- **AND** concurrent refresh attempts are coalesced
- **AND** subsequent API requests use the refreshed token

#### Scenario: Refresh failure returns to sign-in

- **WHEN** token refresh fails or the API returns 401 after a refresh attempt
- **THEN** the console clears the in-memory session
- **AND** starts Keycloak sign-in while preserving the current path only;
  filter/ordering/page-size/cursor query state is not restored
- **AND** does not retry the failed request indefinitely

#### Scenario: Tokens are not persisted

- **WHEN** the user signs in and navigates the console
- **THEN** no access token, refresh token or ID token is written to browser
  storage, the URL or console logs

### Requirement: OIDC transaction handling is gated by D-M4-16

The console SHALL NOT implement OIDC transaction handling until D-M4-16 is
recorded as Option A or Option B. Option A (recommended) accepts the
adapter-owned `keycloak-js` localStorage/cookie record; Option B requires an
alternative OIDC client or maintained fork with tab-scoped, short-lived,
one-time state.

#### Scenario: Option A residual is explicit

- **WHEN** the owner records D-M4-16 Option A
- **THEN** the adapter-owned localStorage/cookie record is accepted as a
  documented residual
- **AND** it stores state, nonce, redirect URI, PKCE verifier and login
  metadata with one-hour logical expiry and one-time removal
- **AND** the cookie fallback is JS-readable with 60-minute expiry and no
  explicit Secure/HttpOnly/SameSite/path attributes
- **AND** the console does not claim tab-scoped storage

#### Scenario: Option B tab-scoped state

- **WHEN** D-M4-16 Option B is approved
- **THEN** transaction persistence is tab-scoped, short-lived and one-time
- **AND** entries are removed on success, failure, cancellation and timeout
- **AND** state/nonce are validated

### Requirement: OIDC transaction material is bounded and private

Under Option A the console SHALL use the adapter-owned token-free `keycloak-js`
record (state, nonce, redirect URI, PKCE verifier, login metadata; one-hour,
one-time, same-origin/cross-tab) and SHALL NOT add a second app-managed
PKCE/OIDC-state store. Under Option B it SHALL use tab-scoped, short-lived,
one-time state. Transaction material SHALL contain no tokens, filters, cursor or
pagination and SHALL NOT be logged or sent to analytics. Access/refresh tokens
SHALL remain memory-only.

#### Scenario: Normal storage and callback consumption

- **WHEN** the user starts login and returns through `/auth/callback`
- **THEN** the adapter-owned transaction record is read once and removed
- **AND** state and nonce are validated before an authenticated session exists

#### Scenario: One-time state and replay rejection

- **WHEN** the same callback state is replayed or the app-owned replay marker is
  missing/reused
- **THEN** the console does not create an authenticated session
- **AND** clears transient state and shows sign-in
- **AND** the app-owned marker is separate from adapter-owned storage and is not
  OIDC transaction state

#### Scenario: Expired or malformed transaction record

- **WHEN** a callback record is expired, malformed or missing
- **THEN** no authenticated session is created
- **AND** the console starts a fresh sign-in

#### Scenario: localStorage unavailable and cookie fallback

- **WHEN** localStorage is unavailable and the adapter uses its cookie fallback
- **THEN** the residual is documented as JS-readable, 60-minute, same-origin and
  without explicit Secure/HttpOnly/SameSite/path attributes
- **AND** because the adapter sets no `Path`, a nested-route login may write a
  cookie unreadable at `/auth/callback`
- **AND** the console detects the fallback before login and starts the flow
  from `/` with the return path stored separately, or fails closed with a clear
  message
- **AND** it does not claim nested-route fallback support
- **AND** one-time state/nonce validation still applies

#### Scenario: Concurrent tab logins

- **WHEN** two tabs start login flows concurrently
- **THEN** each callback is validated against its own state/nonce
- **AND** concurrent flows use distinct entries and do not overwrite each other
  under normal operation
- **AND** shared adapter storage is not tab-isolated; a callback carrying
  another flow's state can consume that entry, and storage-full handling may
  clear other entries
- **AND** that residual is documented and tested

#### Scenario: Cleanup on every exit

- **WHEN** login succeeds, errors, is cancelled or times out
- **THEN** consumed/abandoned app-owned and adapter transaction entries are
  removed or expire according to the selected option
- **AND** no transaction data reaches logs, analytics or telemetry

#### Scenario: Silent SSO with missing transaction state

- **WHEN** silent SSO returns with missing/expired/invalid transaction state
- **THEN** no authenticated session is created
- **AND** explicit login remains available and works if silent SSO fails

#### Scenario: Transaction material is not query state

- **WHEN** transaction state is persisted
- **THEN** it contains no event filters, cursor, pagination values, access
  token or refresh token
- **AND** no transaction material is written to logs or analytics

### Requirement: OIDC state and nonce are validated

The console SHALL validate the returned OIDC `state` and `nonce`, directly or
through the selected OIDC client under Option A, and SHALL reject a mismatch
instead of completing sign-in. It SHALL NOT add a second app-managed
PKCE/OIDC-state store.

#### Scenario: State and nonce are validated

- **WHEN** the authorization response returns to the console
- **THEN** the console validates the returned `state` and `nonce` directly or
  through the selected OIDC client under Option A
- **AND** rejects a mismatch instead of completing sign-in
- **AND** starts a fresh sign-in without creating an authenticated session
- **AND** does not add a second app-managed PKCE/OIDC-state store

#### Scenario: Callback replay is rejected

- **WHEN** a callback response arrives without the app-owned one-time callback
  marker or with a reused marker
- **THEN** the console does not complete sign-in
- **AND** clears any transient state and shows the sign-in screen

### Requirement: Login return is path-only

The console SHALL pass the exact pre-registered `/auth/callback` redirect URI
explicitly to Keycloak initialization/login and SHALL restore only a
root-relative internal post-login path from an app-owned, tab-scoped,
short-lived, one-time store separate from `keycloak-js` callback storage.
Absolute same-origin URLs are rejected. Filter, ordering, page-size and cursor
query state SHALL NOT be sent to Keycloak or restored.

#### Scenario: Login return excludes query state

- **WHEN** the console starts Keycloak sign-in from a filtered explorer route
- **THEN** the explicit redirect URI contains only the exact callback path
- **AND** filter/ordering/page-size/cursor state is not sent to Keycloak or
  stored in the callback entry
- **AND** only the intended path is restored after sign-in

#### Scenario: Unsafe return path is rejected

- **WHEN** the stored return value is `//host`, `/\host`, a scheme, an external
  origin, `%2f`/`%5c`-encoded separators or otherwise normalizes externally
- **THEN** the console ignores it and returns to `/events`
- **AND** never navigates to an external origin
- **AND** app-owned return/logout state has a 10-minute TTL and startup cleanup
  removes only expired/abandoned entries after the current transaction

#### Scenario: Authorization response parameters are removed

- **WHEN** `/auth/callback` completes successfully or with an error
- **THEN** the authorization `code`/`state` parameters are removed from the
  address bar and current history entry
- **AND** they are not forwarded to later requests or logs

### Requirement: Silent check is bounded

The console SHALL bound Keycloak silent-check initialization with an app-level
timeout and SHALL show the in-app sign-in screen when the silent check is
blocked or unresponsive. After timeout it SHALL set a terminal aborted state
and SHALL NOT adopt any late adapter auth event or token into an authenticated
session.

#### Scenario: Silent-check redirect is registered

- **WHEN** the console starts the silent-check iframe
- **THEN** `http://127.0.0.1:5174/silent-check-sso.html` is a registered valid
  redirect URI for the `audit-console` client
- **AND** Keycloak returns the silent-check bounce page rather than an
  invalid-redirect error

#### Scenario: Silent check cannot complete

- **WHEN** the silent-check iframe (Keycloak authorize → same-origin bounce
  page) is blocked or receives no response
- **THEN** the console abandons the app-level init within an independent
  bounded timeout
- **AND** sets a terminal aborted state and discards/neutralizes the adapter
  instance
- **AND** ignores any late init result or auth event, clears any late tokens,
  and does not render audit data or issue an authenticated API request
- **AND** shows the in-app sign-in screen
- **AND** does not wait indefinitely or enter a prompt-none redirect loop
- **AND** the hidden iframe/listener residual is documented because the adapter
  exposes no public removal API

#### Scenario: Late silent callback after timeout

- **WHEN** the app-level timeout has fired and a silent-check callback or auth
  success arrives later
- **THEN** the terminal aborted state ignores it
- **AND** any tokens it may have set are cleared
- **AND** no app session, audit data or authenticated API request is created
- **AND** the user remains on the sign-in screen

#### Scenario: Explicit login works when silent SSO is blocked

- **WHEN** browser privacy settings block silent SSO
- **THEN** the user can activate explicit sign-in from the sign-in screen
- **AND** the explicit login completes without depending on the silent check

#### Scenario: Suppression mode still permits explicit login

- **WHEN** the silent-SSO suppression flag is set
- **THEN** Keycloak is minimally initialized with `checkLoginIframe: false`, no
  onLoad/silent check/silent URI and no 3p-cookie/silent iframe work
- **AND** explicit sign-in works without a silent check
- **AND** the flag clears only after successful authentication

### Requirement: RP-initiated logout uses an extended form POST

The console SHALL sign out with a custom top-level HTML form POST to the
`end_session_endpoint` from validated OIDC discovery metadata. The adapter
supports POST with `id_token_hint`, `client_id` and
`post_logout_redirect_uri` but no logout `state`; M4 intentionally adds
one-time state validation as an extension, not a workaround. The form SHALL
send those fields plus the one-time `state`.

#### Scenario: User signs out

- **WHEN** an authenticated user activates sign-out
- **THEN** the console reads the in-memory ID token into the one-shot form field
  before clearing app state
- **AND** sets an app-owned tab-scoped suppression/logout-pending marker before
  submitting, separate from adapter-owned `kc-callback-*` storage
- **AND** clears access/refresh tokens, app session and fetched audit data
- **AND** submits a top-level form POST to the trusted discovery
  `end_session_endpoint`
- **AND** the form contains `id_token_hint`, `post_logout_redirect_uri`,
  one-time `state`, and OIDC `client_id` `audit-console` (not the API audience)
- **AND** returns to the exact pre-registered post-logout URI
- **AND** removes the one-shot form field only after `form.submit()` is
  initiated/on unload, never before the POST body captures `id_token_hint`
- **AND** never persists or caches the ID token

#### Scenario: Endpoint and redirect are trusted

- **WHEN** the console builds the logout form
- **THEN** it fetches and validates `/.well-known/openid-configuration` rather
  than assuming the adapter constructs a discovery endpoint
- **AND** the discovery `issuer` exactly equals the configured issuer
- **AND** the `end_session_endpoint` is HTTPS (loopback HTTP only in
  development) and on that issuer origin
- **AND** discovery is CORS-readable or reached through a same-origin proxy
- **AND** the redirect exactly matches the pre-registered post-logout URI
- **AND** no wildcard redirect is accepted

#### Scenario: Logout state is one-time and bounded

- **WHEN** the console starts logout
- **THEN** it generates a one-time, tab-scoped cryptographically random `state`
  (`crypto.randomUUID`/`getRandomValues`) with a 10-minute TTL
- **AND** validates and removes that state when the logout response returns
- **AND** rejects a mismatched or reused state
- **AND** startup cleanup removes only expired/abandoned entries after the
  current transaction is handled, and state is cleared on failure,
  cancellation or success
- **AND** the app-owned callback/replay marker is cryptographically random,
  one-time and removed on success/failure/cancel/timeout with the same TTL

#### Scenario: ID token is unavailable

- **WHEN** the ID token has already been cleared before sign-out
- **THEN** the console clears local session/data and shows the sign-in screen
- **AND** sets a tab-scoped flag that suppresses automatic silent SSO across
  reloads until successful explicit sign-in
- **AND** clears that flag only after successful authentication, not on a
  failed/cancelled sign-in attempt
- **AND** documents that the IdP SSO session may remain alive
- **AND** does not cache an ID token or call the logout endpoint without
  `id_token_hint`
- **AND** fail-closes to the sign-in screen if the tab-scoped storage API
  throws

#### Scenario: Post-logout state is validated and removed

- **WHEN** the browser returns to the console after logout with a `state`
  query value
- **THEN** a pre-init bootstrap guard or a flag consumed by `init()` handles it
  before Keycloak init/silent check; a render-time `AuthGate` branch alone is
  insufficient
- **AND** validates and removes the one-time state with a replace navigation
  before redirecting to the requested route
- **AND** missing/mismatched/reused/expired state keeps the silent-SSO
  suppression flag set and shows sign-in
- **AND** does not forward it to the API or treat it as an explorer filter
- **AND** gateway access logs redact the post-logout `state` query

#### Scenario: Logout dependency failure

- **WHEN** pre-submit discovery/endpoint validation fails or its 10-second
  development timeout expires
- **THEN** the console clears local session/data, removes the one-shot form
  field, sets the silent-SSO suppression flag and shows a sanitized failure
  state
- **AND** the suppression marker is already set before any top-level form
  submit, so an unobservable post-submit network/Keycloak failure leaves the
  next load suppressed (documented residual)
- **AND** only the documented storage-unavailable fail-closed residual may be
  recorded instead
- **AND** does not cache or log the ID token

#### Scenario: Back navigation after sign-out

- **WHEN** the user navigates back after signing out, including a browser
  back-forward cache restore or a Back/Forward `popstate`
- **THEN** the console always forces a fresh session validation and clears
  rendered audit data before restoring the view
- **AND** does not use `event.isTrusted` as the discriminator
- **AND** does not render previously fetched audit records from memory or cache

### Requirement: Logout tokens are not exposed

No logout token SHALL appear in the URL, history, persistent storage,
application logs, gateway body logs or analytics.

#### Scenario: Tokens are absent from logout URLs and logs

- **WHEN** logout is submitted or the browser returns to the console
- **THEN** no `id_token_hint`, access token or refresh token appears in the
  URL, browser history, persistent storage, application logs or gateway body
  logs
- **AND** the logout request body is not logged
- **AND** a real browser test against the development Keycloak confirms it

### Requirement: 401 and 403 have distinct user outcomes

The console SHALL treat 401 as an authentication failure that starts sign-in or
waits for an in-flight refresh, and 403 as an authorization-denied state. Route
protection SHALL NOT be treated as API authorization.

#### Scenario: Authenticated user lacks the audit-read role

- **WHEN** the API returns 403 for a console request
- **THEN** the console shows an access-denied state
- **AND** it does not sign the user out or retry in a loop

#### Scenario: Missing or expired token

- **WHEN** the API returns 401 and no refresh is in flight
- **THEN** the console starts sign-in and preserves the requested path only;
  filter/ordering/page-size/cursor query state is not restored
- **AND** it does not display the protected response

#### Scenario: 401 during refresh

- **WHEN** an API request receives 401 while a token refresh is in flight
- **THEN** the console waits for that refresh and retries the request once
- **AND** starts sign-in only if the refreshed request still fails

#### Scenario: API authorization remains authoritative

- **WHEN** a user can see a console route but the API rejects the request
- **THEN** the console presents the API outcome
- **AND** does not claim that route visibility grants access

#### Scenario: Sign-out in another tab

- **WHEN** the user signs out in another tab and the session-status iframe is
  disabled
- **THEN** the console detects the ended session on the next refresh or 401
- **AND** does not rely solely on the iframe-only `onAuthLogout` callback

### Requirement: Keycloak configuration fails closed

The console SHALL use documented development Keycloak fixtures only in
development builds, SHALL NOT commit real credentials, and SHALL fail visibly
when required authentication configuration is missing, invalid, or still a
development/placeholder value in a production build.

#### Scenario: Missing or invalid Keycloak configuration

- **WHEN** required Keycloak URL, realm or client settings are absent or
  invalid
- **THEN** the console shows a sanitized configuration/authentication error
- **AND** does not fall back to an unauthenticated production mode

#### Scenario: Production refuses development authentication values

- **WHEN** a production build uses the development realm, development client,
  loopback or non-HTTPS Keycloak URL, or example/placeholder values
- **THEN** the console shows a sanitized configuration error
- **AND** does not begin a development login or expose protected routes

#### Scenario: Production build mode is not a development mode

- **WHEN** a build is made with a development-like mode name but is a production
  build
- **THEN** the console still applies production configuration guards
- **AND** the development bypass remains unavailable

#### Scenario: Build target cannot be selected by NODE_ENV

- **WHEN** a production artifact is built with `NODE_ENV=development`
- **THEN** an explicit build-target guard still applies production
  authentication rules
- **AND** the development bypass and development Keycloak fixtures remain
  unavailable

#### Scenario: Missing build target fails closed

- **WHEN** a build runs without `VITE_BUILD_TARGET=production`
- **THEN** the build fails
- **AND** the runtime production guard remains defense-in-depth only

#### Scenario: Development fixture values are explicitly labelled

- **WHEN** the console example environment uses local development Keycloak
  values
- **THEN** they are labelled as development-only synthetic fixtures
- **AND** are not represented as production configuration
