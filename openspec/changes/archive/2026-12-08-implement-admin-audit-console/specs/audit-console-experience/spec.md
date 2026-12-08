# Spec Delta: Audit Console Experience

## Purpose

Defines the cross-cutting console shell, navigation, responsive layout, theme,
consistent state presentation, keyboard behavior, document security headers and
accessibility shared by all read-only console views.

## ADDED Requirements

### Requirement: Read-only application shell

The console SHALL provide a persistent shell with navigation for Audit Events
and Batches, a main content landmark, a skip link and a clearly read-only
surface. It SHALL NOT expose create, edit, delete or correction controls.

#### Scenario: Primary navigation is available

- **WHEN** an authenticated user opens the console
- **THEN** the shell provides Events and Batches navigation
- **AND** the current route is identifiable

#### Scenario: No write controls exist

- **WHEN** any console route is rendered
- **THEN** no control offers editing, deleting, correcting or exporting audit
  records
- **AND** the UI states that the console is read-only

#### Scenario: Skip navigation works

- **WHEN** a keyboard user activates the skip link
- **THEN** focus moves to the main content landmark
- **AND** the intervening navigation is bypassed

### Requirement: Responsive layout

The console SHALL preserve access to navigation, filters, data tables and
actions at desktop and narrower viewport widths without silently removing
content.

#### Scenario: Desktop layout

- **WHEN** the console is displayed at a desktop width
- **THEN** the shell presents persistent navigation and the main work area
- **AND** data tables retain their headers and actions

#### Scenario: Narrow viewport

- **WHEN** the console is displayed at a narrow width
- **THEN** navigation and filters remain reachable through an accessible
  compact presentation
- **AND** tables remain usable through horizontal scrolling or an equivalent

### Requirement: Consistent state presentation

All data views SHALL use consistent loading, empty, error/retry,
rate-limited, authorization-denied and not-found presentations with accessible
announcements and sanitized messages.

#### Scenario: Loading is announced

- **WHEN** a route is loading data
- **THEN** the console exposes a polite status or busy indication
- **AND** does not present stale content as current

#### Scenario: Empty state explains the outcome

- **WHEN** a successful request returns no records
- **THEN** the console explains whether no records exist or no filters matched
- **AND** offers the relevant next action, such as clearing filters

#### Scenario: Error state is actionable

- **WHEN** a request fails unexpectedly
- **THEN** the console shows a sanitized error and retry action
- **AND** does not expose stack traces, tokens or payload values

#### Scenario: Rate-limited state is shared

- **WHEN** any data view receives 429
- **THEN** it uses the shared rate-limited presentation and parsed retry window
  capped at 60 seconds without an unbounded timer
- **AND** does not invent a countdown when no header is present

#### Scenario: Authorization-denied state is distinct

- **WHEN** the API returns 403
- **THEN** the console shows an access-denied explanation distinct from sign-in
- **AND** keeps the user's authenticated session unless they choose to sign out

### Requirement: Keyboard and focus behavior

Every interactive control SHALL be keyboard operable with a visible focus
indicator, logical focus order and managed focus when a dialog, drawer or
expanded filter surface opens or closes.

#### Scenario: Logical keyboard traversal

- **WHEN** a keyboard-only user traverses a route
- **THEN** controls receive focus in a logical order
- **AND** focus is never trapped outside an explicitly modal surface

#### Scenario: Modal surface focus

- **WHEN** a dialog or mobile filter drawer opens
- **THEN** focus moves into it and is contained while it is modal
- **AND** closing it returns focus to the control that opened it

#### Scenario: Escape closes a dismissible surface

- **WHEN** a dismissible dialog, drawer or menu is open
- **THEN** pressing Escape closes it
- **AND** focus returns to a sensible trigger

### Requirement: Semantic forms and data presentation

Forms SHALL use explicit labels, grouped controls, inline errors linked to
their fields, and semantic tables with captions and header scopes. Status and
outcome SHALL be conveyed by text as well as color.

#### Scenario: Filter fields are labelled

- **WHEN** a filter control is rendered
- **THEN** it has a programmatic label
- **AND** its validation message is associated with the control

#### Scenario: Data table is semantic

- **WHEN** tabular event or count data is presented
- **THEN** the table has a caption, column headers and appropriate header
  scopes
- **AND** row actions are reachable links or buttons

#### Scenario: Status is not color-only

- **WHEN** a status badge or indicator is shown
- **THEN** its meaning is present in text
- **AND** color is supplementary

#### Scenario: Contrast and focus remain usable

- **WHEN** the console is used with either theme
- **THEN** text, focus indicators and controls meet the project's
  accessibility contrast target
- **AND** the theme does not remove visible focus

### Requirement: Theme behavior

The console SHALL support light and dark themes, persist only an explicit user
choice, and otherwise follow the operating-system preference without converting
that fallback into a stored choice.

#### Scenario: User toggles the theme

- **WHEN** the user selects the other theme
- **THEN** the console applies it to the whole shell
- **AND** stores the explicit preference locally

#### Scenario: Stored preference wins

- **WHEN** an explicit stored theme preference exists
- **THEN** the console uses it instead of the system preference

#### Scenario: System preference is the fallback

- **WHEN** no explicit stored preference exists
- **THEN** the console follows the operating-system color-scheme preference
- **AND** does not persist the system-derived value as an explicit user choice

### Requirement: Console document security headers

The console HTML document and silent-check page SHALL be served with a
restrictive Content-Security-Policy, framing protection,
`Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`,
`Cache-Control: no-store`, and HSTS in production. Hashed static assets may use
normal long-lived caching. Development may use documented development headers,
but the production gateway requirement SHALL be recorded.

#### Scenario: Production document headers

- **WHEN** the console is served by its production gateway
- **THEN** the document carries the documented CSP, framing, referrer, nosniff,
  no-store and HSTS headers
- **AND** the CSP permits the configured Keycloak origin for the OIDC token,
  silent-check and POST-logout flow without allowing arbitrary script origins

#### Scenario: Development headers are explicit

- **WHEN** the console is served by the development server
- **THEN** the development headers and any production-only differences are
  documented
- **AND** development-only Vite HMR inline/WebSocket allowances are never
  applied to the production policy
- **AND** the console does not rely on a third-party script origin for core
  behavior

#### Scenario: Framing is path-specific

- **WHEN** another origin attempts to frame the console document
- **THEN** the console document is not frameable
- **AND** it is served with `X-Frame-Options: DENY` and
  `frame-ancestors 'none'`
- **AND** the silent-check document may be framed only by the console origin
  and is served with `X-Frame-Options: SAMEORIGIN` (or no XFO) and
  `frame-ancestors 'self'`
- **AND** the console may frame the configured Keycloak origin and the
  same-origin `/silent-check-sso.html` for the silent/third-party-cookie check

### Requirement: URL privacy

The console SHALL keep tokens, payload contents and the signed pagination
cursor out of console document URL/address bar/browser history URL. Supported filters,
ordering and page size may appear; the cursor SHALL live in `history.state` and
be sent only as the `/v1/events` API query parameter. The UI SHALL provide a
clear-filters action and document that shared filter URLs may contain sensitive
values. The Keycloak login return URI SHALL contain only the console path.

#### Scenario: Tokens are absent from URLs

- **WHEN** a user signs in, navigates or signs out
- **THEN** no access, refresh or ID token appears in the URL, browser history
  or logout query string
- **AND** the Keycloak login return URI contains no filter, ordering,
  page-size or cursor query state

#### Scenario: Filter URLs are shareable but potentially sensitive

- **WHEN** the user shares an explorer URL
- **THEN** the console document URL may contain supported filter values but
  never a cursor
- **AND** the cursor is sent only as the `/v1/events` API query parameter
- **AND** the console provides a clear-filters action
- **AND** the documentation notes that those values may be sensitive

#### Scenario: Cursor lives in history state and the API query

- **WHEN** the user navigates to another result page
- **THEN** the cursor is stored in `history.state` and never in the console
  document URL/history
- **AND** it is sent only as the `/v1/events` API query parameter
- **AND** browser Back/Forward restore the corresponding history-state cursor

### Requirement: Referrer privacy

The console SHALL apply `Referrer-Policy: no-referrer` so external destinations
do not receive the console URL or its query state.

#### Scenario: Referrer is suppressed

- **WHEN** the console navigates to an external destination
- **THEN** the browser does not send the console URL as a referrer
- **AND** no third-party resource receives console query state

### Requirement: Gateway access logs redact query strings

Gateway access logs for the console document (including the post-logout `/`
return), `/auth/callback`, `/silent-check-sso.html` and `/v1/events` SHALL
redact query strings so OIDC codes/state, logout state, filters and cursors do
not appear.

#### Scenario: Gateway access logs are redacted

- **WHEN** the console document (including the post-logout `/` return), OIDC
  callback/silent-check page or `/v1/events` is requested through the
  production gateway
- **THEN** query strings are redacted from gateway access logs
- **AND** OIDC transaction/logout state, filter values and cursors do not appear
  in those logs

### Requirement: Request lifecycle and stale-response safety

When filters, ordering, pagination or routes change, the console SHALL cancel
or ignore superseded requests, SHALL prevent duplicate submissions, and SHALL
not display a stale response as the result of the current query.

#### Scenario: Superseded request is ignored

- **WHEN** a new query starts before the previous query completes
- **THEN** the console ignores the superseded response
- **AND** displays only the current query's result

#### Scenario: Duplicate navigation is prevented

- **WHEN** a page or submit action is already in progress
- **THEN** the console disables or otherwise guards duplicate activation
- **AND** preserves a clear progress indication

#### Scenario: Slow or hung response keeps layout usable

- **WHEN** a request takes noticeably long or never settles
- **THEN** the console shows progress without blocking unrelated navigation
- **AND** exposes a bounded timeout with a cancel/retry path
- **AND** does not spin indefinitely

### Requirement: API requests stay same-origin

The console SHALL send API requests only to a relative/empty base or an absolute
same-origin URL resolved against the console origin. It SHALL reject
protocol-relative (`//`), credentialed, non-HTTP(S), backslash and
percent-encoded/ambiguous external bases, and SHALL use `credentials: 'omit'`.

#### Scenario: Empty or relative base is same-origin

- **WHEN** the API base is empty or relative
- **THEN** the request resolves to the console origin
- **AND** the bearer token is sent only to that origin

#### Scenario: Same-origin absolute base is accepted

- **WHEN** the API base is an absolute HTTP(S) URL whose origin equals the
  console origin
- **THEN** the request is sent to that same origin
- **AND** no cross-origin request or token is produced

#### Scenario: External or ambiguous base is rejected

- **WHEN** the API base is protocol-relative, credentialed, non-HTTP(S),
  contains backslashes, is percent-encoded/ambiguous or resolves to another
  origin
- **THEN** the console shows a sanitized configuration error
- **AND** no request or bearer token is sent

### Requirement: Client-side privacy

The console SHALL NOT send audit data to third-party telemetry, SHALL NOT log
tokens, credentials, filter/ordering/page-size values, cursor values or payload
contents, and SHALL NOT place tokens in URLs or browser storage. A cursor SHALL
live in `history.state` and the `/v1/events` API query only; it SHALL NOT
appear in the console document URL/history, logs, analytics events or
third-party requests.

#### Scenario: No third-party analytics

- **WHEN** the console is used
- **THEN** no audit payload, token, filter/ordering/page-size value or cursor
  is sent to an analytics, telemetry or CDN service
- **AND** the configured Keycloak origin receives only the path-only login
  return, never filter/ordering/page-size/cursor query state
- **AND** no third-party script is required for core behavior

#### Scenario: Logs remain safe

- **WHEN** the console handles an error or renders an event
- **THEN** its logs do not contain tokens, credentials, filter/ordering/
  page-size values, cursor values or event payload contents

#### Scenario: Console-origin storage contains no tokens

- **WHEN** the console completes sign-in, refresh or sign-out
- **THEN** storage for the console origin contains no access, refresh or ID
  token
- **AND** transient OIDC callback state, if present, contains no tokens and is
  bounded by the authentication capability
- **AND** Keycloak-origin cookies remain an IdP boundary outside the console's
  control

#### Scenario: Console document URL carries filters but no cursor

- **WHEN** a user shares a console URL
- **THEN** the console document URL contains supported filters, ordering or
  page size
- **AND** does not contain a cursor, access/refresh token, credential or
  payload value
- **AND** the cursor is sent only as the `/v1/events` API query parameter
