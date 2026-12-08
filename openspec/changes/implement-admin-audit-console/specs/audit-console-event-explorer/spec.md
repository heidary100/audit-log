# Spec Delta: Audit Console Event Explorer

## Purpose

Defines the console's read-only audit event explorer: contract-aligned filters,
URL/history-authoritative state, deterministic ordering, opaque cursor
pagination, and complete list states.

## ADDED Requirements

### Requirement: Contract-aligned event queries

The console SHALL query stored events only through `GET /v1/events` using the
exact 20 query parameters defined in `docs/schemas/openapi.v1.yaml`: `order`,
`from`, `to`, `receivedFrom`, `receivedTo`, `category`, `action`, `outcome`,
`producerId`, `sourceProduct`, `sourceEnvironment`, `actorType`, `actorId`,
`entityType`, `entityId`, `batchId`, `requestId`, `correlationId`, `limit` and
`cursor`. It SHALL NOT send `actorIdentifier` or any extra parameter.

#### Scenario: Filters use the canonical parameter names

- **WHEN** the user applies one or more supported filters
- **THEN** the console sends only the corresponding OpenAPI query parameters
- **AND** multiple filters are combined with logical AND by the API

#### Scenario: Identifier search is absent

- **WHEN** the user configures an actor filter
- **THEN** the console exposes only `actorType` and `actorId`
- **AND** it never sends `actorIdentifier` or a username/identifier search

#### Scenario: Unknown URL parameters are not forwarded

- **WHEN** the URL contains an unsupported query parameter
- **THEN** the console does not send it to the API
- **AND** it does not treat it as a supported filter

#### Scenario: Unsupported enum values are rejected before request

- **WHEN** a filter value is outside the enum or format accepted by the
  canonical contract
- **THEN** the console shows an inline validation message
- **AND** does not issue the API request

### Requirement: URL filter state

The console SHALL encode supported filters, ordering and page size in URL query
parameters. Unknown parameters are ignored and never forwarded. Direct
navigation without history-state cursor starts at the first page. The cursor is
never placed in the console document URL, address bar or browser history URL;
it is sent only as the `/v1/events` API query parameter.

#### Scenario: Shared filter URL starts at the first page

- **WHEN** a user opens a URL containing supported filters, ordering or page
  size but no history-state cursor
- **THEN** the console restores those controls
- **AND** requests the first page
- **AND** does not invent or expose a cursor in the console document URL or
  history

#### Scenario: Filter change clears cursor history

- **WHEN** the user changes any filter, ordering or page size while a cursor is
  present
- **THEN** the console clears the history-state cursor
- **AND** requests the first page for the new query

### Requirement: Browser-history cursor navigation

The console SHALL store the signed pagination cursor in the current browser
history entry's `history.state`. "Next" pushes a new entry; Back/Forward restore
the corresponding cursor; there is no independent cursor stack.

#### Scenario: Next and Back move through cursor history

- **WHEN** the user requests the next page and then browser Back
- **THEN** Next pushes a new history entry whose state contains the returned
  cursor
- **AND** Back restores the preceding entry and its cursor
- **AND** Forward restores the later entry and its cursor
- **AND** router history metadata is preserved

#### Scenario: Reload and new navigation differ

- **WHEN** the user reloads the current paginated history entry
- **THEN** its `history.state` cursor is restored and the same page is shown
- **AND** when the same filter URL is opened in a new tab/navigation, it starts
  at the first page

#### Scenario: Cursor is treated as opaque

- **WHEN** the console handles a cursor returned by the API
- **THEN** it stores it only in `history.state` and returns it unchanged
- **AND** does not parse, decode or display it
- **AND** sends it only as the `/v1/events` API query parameter

#### Scenario: Cursor exposure is bounded

- **WHEN** a cursor is stored or used
- **THEN** it is not written to the console document URL/history, application
  logs, analytics, telemetry or third-party requests
- **AND** gateway access logs redact `/v1/events` query strings
- **AND** signed cursors are treated as integrity-protected, not confidential;
  browser devtools/proxies may still observe the API query

### Requirement: Supported filters and validation

The console SHALL expose filters for occurred-time and received-time ranges,
category, action, outcome, producer, source product, source environment, actor
type, actor ID, entity type, entity ID, batch ID, request ID and correlation
ID. It SHALL validate ranges and canonical formats before requesting data.

#### Scenario: Occurred and received ranges are independently applied

- **WHEN** the user supplies `from`/`to` and `receivedFrom`/`receivedTo`
- **THEN** the console sends each supplied bound independently
- **AND** does not substitute one range for the other

#### Scenario: Invalid time range blocks the request

- **WHEN** a lower time bound is later than its upper bound
- **THEN** the console shows an inline validation message
- **AND** does not send the request

#### Scenario: Nonexistent local time is rejected

- **WHEN** a browser-local datetime falls in a DST spring-forward gap
- **THEN** the console shows an inline validation error
- **AND** does not send the request

#### Scenario: Ambiguous local time is resolved explicitly

- **WHEN** a browser-local datetime falls in a DST fall-back overlap
- **THEN** the console uses the earlier occurrence and shows the resolved UTC
  value
- **AND** sends the resolved RFC 3339 UTC timestamp

#### Scenario: Invalid identifier format blocks the request

- **WHEN** a batch ID or another contract-constrained identifier is malformed
- **THEN** the console shows an inline validation message
- **AND** does not send the request

#### Scenario: Empty filters do not restrict results

- **WHEN** all optional filters are empty
- **THEN** the console omits their query parameters
- **AND** requests the default first page with `limit=50`

#### Scenario: Valid non-preset page size is honored

- **WHEN** the URL contains an integer `limit` within the canonical schema
  range that is not one of the UI presets
- **THEN** the console keeps and sends that exact limit
- **AND** displays it as a custom page size

#### Scenario: Page-size maximum is verified from the contract

- **WHEN** the console validates a custom page size
- **THEN** the maximum is verified against the canonical OpenAPI schema (200)
- **AND** a value above that maximum is rejected locally

#### Scenario: Invalid page size is rejected locally

- **WHEN** `limit` is not an integer within the canonical schema range
- **THEN** the console shows an inline validation message
- **AND** does not issue the API request

### Requirement: Ordering and opaque cursor pagination

The console SHALL support `occurredAt.desc` as the default search ordering and
`receivedAt.asc` as the incremental ordering. It SHALL paginate only with the
API's `nextCursor`, SHALL NOT invent totals or page numbers, and SHALL handle a
rejected cursor as a recoverable invalid-query state.

#### Scenario: Default ordering is newest occurred first

- **WHEN** the user opens the explorer without an ordering
- **THEN** the console requests `occurredAt.desc`
- **AND** labels the ordering as newest occurred first

#### Scenario: Incremental ordering is oldest received first

- **WHEN** the user selects `receivedAt.asc`
- **THEN** the console requests that ordering
- **AND** labels it as incremental oldest-received-first with a visibility-lag
  note

#### Scenario: Next page uses the returned cursor

- **WHEN** the current response has a non-null `nextCursor` and the user
  requests the next page
- **THEN** the console pushes a history entry containing that cursor in
  `history.state`
- **AND** sends the cursor with the unchanged query state
- **AND** replaces the visible rows with the next page

#### Scenario: Last page has no next action

- **WHEN** the current response has `nextCursor: null`
- **THEN** the next-page action is disabled
- **AND** the console does not fabricate a total page count

#### Scenario: Invalid or expired cursor is recoverable

- **WHEN** the API returns 400 for a rejected cursor
- **THEN** the console shows an explanatory error with a restart action
- **AND** restarting clears the history-state cursor and requests the first page

### Requirement: Active query and pagination indication

The console SHALL show active filters, ordering and page size, and SHALL show
whether more results are available without claiming a total result count.

#### Scenario: Active filters are visible

- **WHEN** one or more filters are applied
- **THEN** the console shows each active filter with a remove action
- **AND** removing one updates the URL and re-queries the first page

#### Scenario: Clear-all resets the query

- **WHEN** the user clears all filters
- **THEN** the console removes supported filter parameters and the
  history-state cursor
- **AND** restores the default ordering and page size
- **AND** requests the first page

#### Scenario: Page status is explicit

- **WHEN** a page is displayed
- **THEN** the console reports how many events are shown and whether a next
  page exists
- **AND** does not display an invented total or page number

### Requirement: Complete list states

The explorer SHALL present loading, empty, error, retry, rate-limited and
authorization-denied states without displaying stale data as current.

#### Scenario: Loading state

- **WHEN** a list request is in progress
- **THEN** the console exposes a polite busy/status indication
- **AND** prevents duplicate next-page actions

#### Scenario: Empty state

- **WHEN** the API returns an empty page
- **THEN** the console distinguishes “no events are available” from “no
  filters matched”
- **AND** offers a way to clear filters when filters are active

#### Scenario: Error and retry

- **WHEN** the API is unreachable or returns an unexpected 5xx
- **THEN** the console shows a sanitized error with a retry action
- **AND** does not display the failed page as successful

#### Scenario: Rate limited with retry window

- **WHEN** the API returns 429 with a valid `Retry-After` header
- **THEN** the console stores the parsed window on the typed error, displays a
  countdown capped at 60 seconds and starts no unbounded timer
- **AND** explains that the query was rate limited
- **AND** offers retry after the capped window

#### Scenario: Rate limited without retry window

- **WHEN** the API returns 429 without a usable `Retry-After` header
- **THEN** the console shows the rate-limited state
- **AND** offers a manual retry without inventing a countdown

#### Scenario: Authorization denied

- **WHEN** the API returns 403
- **THEN** the console shows the authorization-denied state
- **AND** does not retry the same request automatically

### Requirement: Accessible event table

The event list SHALL use a semantic table with a caption, column headers,
keyboard-operable event links, and a responsive presentation that preserves
access to every column. Actor display SHALL use the actor type and actor ID,
not the non-searchable identifier field.

#### Scenario: Table semantics

- **WHEN** the list is rendered
- **THEN** it exposes a table caption, column headers and a row link for each
  event
- **AND** status/outcome information is conveyed by text as well as styling

#### Scenario: Actor display avoids identifier search

- **WHEN** an event actor is displayed in the list
- **THEN** the console shows actor type and actor ID when present
- **AND** does not use the non-searchable `actor.identifier` as a filter or
  lookup key

#### Scenario: Unknown response values are safe

- **WHEN** the API returns an unknown outcome, category, action or actor type
- **THEN** the console displays the returned value with a neutral fallback
- **AND** does not crash or infer a stronger meaning

#### Scenario: Keyboard operation

- **WHEN** a keyboard-only user navigates the list
- **THEN** every event link and pagination control is reachable and operable
- **AND** focus remains visible

#### Scenario: Narrow viewport

- **WHEN** the viewport is narrow
- **THEN** the table remains usable through horizontal scrolling or an
  equivalent accessible presentation
- **AND** no column is silently removed from the accessible content
