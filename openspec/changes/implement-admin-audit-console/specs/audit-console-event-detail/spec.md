# Spec Delta: Audit Console Event Detail

## Purpose

Defines the read-only stored-event detail view, including envelope metadata,
canonical event fields, structured change rendering, redaction presentation,
safe payload display and missing or malformed data handling.

## ADDED Requirements

### Requirement: Event detail lookup by public event ID

The console SHALL fetch one stored event through
`GET /v1/events/{eventId}` using the public `eventId`. It SHALL validate the
identifier against the canonical UUID form before requesting data and SHALL NOT
display an internal storage identifier.

#### Scenario: Valid event is loaded

- **WHEN** the user opens a detail route with a canonical event UUID
- **THEN** the console requests `GET /v1/events/{eventId}`
- **AND** renders the returned stored-event envelope

#### Scenario: Malformed event ID avoids a request

- **WHEN** the route contains a malformed event identifier
- **THEN** the console shows an invalid-identifier state
- **AND** does not issue the API request

#### Scenario: Event is not in hot storage

- **WHEN** the API returns 404
- **THEN** the console shows a not-found state
- **AND** offers a way back to the event list

#### Scenario: Event detail is forbidden or unauthorized

- **WHEN** the API returns 403 or 401
- **THEN** the console uses the authorization-denied or sign-in outcome
  defined by the authentication capability
- **AND** does not render the failed response as an event

### Requirement: Stored-event envelope presentation

The detail view SHALL present server envelope fields (`receivedAt`,
`producerId`, `redactionApplied`, `redactedPaths`) separately from the
canonical event, and SHALL present readable timestamps and identifiers.

#### Scenario: Envelope metadata is separated

- **WHEN** a stored event is displayed
- **THEN** receipt time, producer identity and redaction metadata are shown
  outside the event payload
- **AND** the event ID is shown as the public identifier

#### Scenario: Timestamps are readable

- **WHEN** an occurred or received timestamp is displayed
- **THEN** the console shows a human-readable value
- **AND** the exact stored value remains available for verification

#### Scenario: Unknown response properties are tolerated

- **WHEN** the API returns a new backward-compatible property
- **THEN** the console ignores or safely displays it without failing the view

### Requirement: Canonical event fields are presented

The detail view SHALL present the canonical event's actor, entity, error,
context, metadata and batch fields when present, SHALL use `entity.label` for a
human-readable entity label, SHALL treat `error.message` as optional, and SHALL
distinguish absent from explicit null.

#### Scenario: Actor and entity are shown

- **WHEN** an event contains actor and entity data
- **THEN** the console shows actor type, actor ID and entity type/ID
- **AND** shows `entity.label` only as a display label when present

#### Scenario: Error message is optional

- **WHEN** an event error object has a code but no message
- **THEN** the console shows the error code without inventing a message
- **AND** remains usable

#### Scenario: Context and metadata are shown safely

- **WHEN** an event contains context or metadata objects
- **THEN** the console presents them through the safe JSON view
- **AND** treats absent and null values distinctly

#### Scenario: Authentication event omits entity/change

- **WHEN** an AUTHENTICATION event is displayed
- **THEN** the console does not present entity/change sections as populated
- **AND** shows available authentication context

### Requirement: Event classification and source fields are presented

The detail view SHALL present `schemaVersion`, `source.product`,
`source.environment`, `category`, `action` and `outcome` before the structured
payload sections.

#### Scenario: Classification header is complete

- **WHEN** a stored event is displayed
- **THEN** the console shows schema version, source product/environment,
  category, action and outcome
- **AND** these fields are not lost when optional payload sections are absent

#### Scenario: Unknown event enum is neutral

- **WHEN** category, action or outcome is an unknown future value
- **THEN** the console displays the raw value with a neutral fallback
- **AND** does not map `PARTIAL` as an event outcome (it is batch-only)

### Requirement: Actor identifier display policy

If the detail view displays a returned `actor.identifier`, it SHALL be read-only
audit evidence, SHALL NOT be used as a filter, lookup key or link target, and
`[REDACTED]` or absent identifiers SHALL be presented explicitly. The list view
SHALL use actor type and actor ID rather than the identifier.

#### Scenario: Identifier is present

- **WHEN** a USER or SERVICE actor has an identifier
- **THEN** the detail view may show it as read-only audit evidence
- **AND** does not make it searchable or linked

#### Scenario: Identifier is masked

- **WHEN** an actor identifier is `[REDACTED]` or absent
- **THEN** the console shows the masked or not-recorded state
- **AND** does not reconstruct the original value

#### Scenario: Identifier is not a list key

- **WHEN** the event list displays an actor
- **THEN** it uses actor type and actor ID
- **AND** does not use `actor.identifier` as a lookup or filter key

### Requirement: Structured change presentation

The detail view SHALL present `change.before`, `change.after` and
`change.attempted` when present, SHALL distinguish missing or null change data
from empty objects, and SHALL NOT render an authentication event as having an
entity change.

#### Scenario: Before and after are shown

- **WHEN** an event contains before and after snapshots
- **THEN** the console presents both values in a structured, comparable view
- **AND** preserves nested JSON structure

#### Scenario: Attempted-only change is shown

- **WHEN** an event contains only `change.attempted`
- **THEN** the console presents the attempted value without inventing a
  before/after pair

#### Scenario: Missing change is explicit

- **WHEN** an event has no change object or a null change
- **THEN** the console states that no change was recorded
- **AND** does not render an empty editor-like control

### Requirement: Redaction is presented without reconstruction

The detail view SHALL show `redactionApplied`, every returned `redactedPaths`
entry, and `[REDACTED]` values as masked data. It SHALL NOT attempt to recover,
guess or display original values.

#### Scenario: Redacted event is marked

- **WHEN** `redactionApplied` is true
- **THEN** the console marks the event as redacted
- **AND** lists the returned JSON Pointer paths

#### Scenario: Masked values are visually identified

- **WHEN** a payload value is `[REDACTED]`
- **THEN** the console presents it as masked data rather than a normal value
- **AND** does not claim it is the original content

#### Scenario: Unredacted event is shown accurately

- **WHEN** `redactionApplied` is false and `redactedPaths` is empty
- **THEN** the console does not show a redaction warning as if values were
  masked
- **AND** still presents the payload as service-processed data

### Requirement: Safe payload rendering

The detail view SHALL render event payloads as escaped text or structured
JSON-safe elements. It SHALL NOT use unsanitized HTML injection, execute
payload content, or log payload values, tokens or credentials.

#### Scenario: HTML-like values are escaped

- **WHEN** a payload string contains HTML or script-like text
- **THEN** the console displays it as inert text
- **AND** does not execute or inject it into the document

#### Scenario: Payload values are not logged

- **WHEN** the detail view renders or fails to render a payload
- **THEN** the console does not write event values, tokens or credentials to
  its logs

#### Scenario: Large payload remains inspectable

- **WHEN** a nested payload exceeds the initial display area
- **THEN** the console provides an expandable or scrollable presentation
- **AND** does not silently discard the data

### Requirement: Missing, malformed and unavailable data states

The detail view SHALL handle missing optional fields, unexpected shapes,
network failures, rate limiting and server errors with an explicit state rather
than a blank or misleading page.

#### Scenario: Optional fields are absent

- **WHEN** actor, entity, error, context, batch or metadata is absent
- **THEN** the console shows an explicit not-recorded value
- **AND** continues rendering the rest of the event

#### Scenario: Payload shape is unexpected

- **WHEN** a field has an unexpected but JSON-safe shape
- **THEN** the console shows a safe fallback representation
- **AND** does not crash the route

#### Scenario: Rate limited detail request

- **WHEN** the API returns 429 with a valid `Retry-After`
- **THEN** the console shows the shared rate-limited state with the retry
  window

#### Scenario: Detail request fails

- **WHEN** the API is unreachable or returns an unexpected 5xx
- **THEN** the console shows a sanitized error with retry
- **AND** does not display a fabricated event

### Requirement: Batch reference navigation

When a stored event contains valid `batch` metadata, the detail view SHALL offer
navigation to the derived batch result using the event's `producerId` and
`batch.batchId`.

#### Scenario: Batch metadata is present

- **WHEN** the event contains a `batch.batchId` plus sequence/total metadata
- **THEN** the console shows the batch reference
- **AND** links to the batch result route for that producer and batch ID

#### Scenario: Batch metadata is absent

- **WHEN** the event is not part of a batch
- **THEN** the console does not show a batch link
- **AND** does not invent batch identity
