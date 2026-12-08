# Spec Delta: Audit Console Batch Result

## Purpose

Defines the read-only batch-result lookup and presentation, including
producer/batch identity, derived status, counts, integrity issues and
partial-success semantics without a stored summary.

## ADDED Requirements

### Requirement: Batch lookup uses the derived endpoint

The console SHALL lookup a batch only through
`GET /v1/producers/{producerId}/batches/{batchId}`, using the trusted producer
identifier and canonical batch UUID. It SHALL NOT invent a batch-list or
stored-summary endpoint.

#### Scenario: Valid producer and batch are requested

- **WHEN** the user supplies a valid producer identifier and batch UUID
- **THEN** the console requests the derived batch endpoint
- **AND** renders the returned result without adding fields

#### Scenario: Invalid producer identifier is rejected locally

- **WHEN** the producer identifier does not match the contract pattern
- **THEN** the console shows an inline validation message
- **AND** does not issue the API request

#### Scenario: Invalid batch UUID is rejected locally

- **WHEN** the batch identifier is not a canonical UUID
- **THEN** the console shows an inline validation message
- **AND** does not issue the API request

#### Scenario: Batch is not in hot storage

- **WHEN** the API returns 404
- **THEN** the console shows a not-found batch state
- **AND** offers a way to correct the lookup

### Requirement: Batch identity is shareable and producer-scoped

The batch route SHALL encode the producer and batch identifiers in the URL so a
result can be reopened or shared, and SHALL keep results scoped to that
producer.

#### Scenario: Batch URL is shareable

- **WHEN** a user opens a batch URL containing producer and batch identifiers
- **THEN** the console restores the lookup and requests that batch
- **AND** does not merge results from another producer

#### Scenario: Event batch reference opens the batch

- **WHEN** the user follows a batch reference from an event detail view
- **THEN** the console opens the batch route with that event's `producerId` and
  `batch.batchId`

### Requirement: Batch status presentation

The console SHALL display the contract statuses `IN_PROGRESS`, `INCOMPLETE`,
`COMPLETE` and `INTEGRITY_ERROR` with text and not color alone.
`IN_PROGRESS` and `INCOMPLETE` SHALL NOT be presented as successful completion.

#### Scenario: In-progress batch

- **WHEN** the API returns `IN_PROGRESS`
- **THEN** the console states that items are still being observed
- **AND** does not display a final overall outcome

#### Scenario: Incomplete batch

- **WHEN** the API returns `INCOMPLETE`
- **THEN** the console states that the staleness window elapsed with missing
  items
- **AND** does not present the batch as successful

#### Scenario: Complete batch

- **WHEN** the API returns `COMPLETE`
- **THEN** the console presents the declared/observed completion state
- **AND** presents the overall outcome

#### Scenario: Integrity-error batch

- **WHEN** the API returns `INTEGRITY_ERROR`
- **THEN** the console presents the integrity-error state
- **AND** does not present a normal overall outcome
- **AND** explains that the normal outcome is suppressed by integrity issues,
  not merely pending

#### Scenario: Unknown status is handled safely

- **WHEN** the API returns a future unknown status value
- **THEN** the console displays the raw value with a neutral fallback
- **AND** does not infer completion, success or failure

### Requirement: Counts and completeness semantics

The console SHALL present `declaredTotal`, `observedCount`, `succeededCount`,
`failedCount` and `missingCount` exactly as returned. Only `declaredTotal` and
`missingCount` are nullable; the other counts are non-negative integers. The
console SHALL NOT compute an invented total. The partition invariant
`succeededCount + failedCount = observedCount` applies to every status.

#### Scenario: Partial observation counts

- **WHEN** a batch is `IN_PROGRESS` or `INCOMPLETE`
- **THEN** the console shows declared, observed, succeeded, failed and missing
  counts
- **AND** treats only declared/missing counts as nullable
- **AND** shows a safe unexpected-shape fallback if a non-null count is null
- **AND** preserves the succeeded-plus-failed partition invariant in display

#### Scenario: Complete counts

- **WHEN** a batch is `COMPLETE`
- **THEN** the console shows the complete counts
- **AND** shows `missingCount` as zero when returned

#### Scenario: Integrity-error nulls

- **WHEN** an `INTEGRITY_ERROR` result has null declared total or missing count
- **THEN** the console presents those values as not determined
- **AND** does not replace them with guessed numbers

#### Scenario: Status-conditional fields are presented without inference

- **WHEN** a batch result is displayed
- **THEN** the console shows the returned counts and outcome without
  recomputing or inventing them
- **AND** for `IN_PROGRESS` or `INCOMPLETE` it shows no overall outcome
- **AND** for `INTEGRITY_ERROR` it explains that the outcome is suppressed and
  shows the returned issues
- **AND** for `COMPLETE` it shows the returned outcome and missing count

### Requirement: Overall outcome only for complete batches

The console SHALL display `overallOutcome` only when the API returns
`COMPLETE`, and SHALL preserve `SUCCESS`, `PARTIAL` and `FAILURE` exactly.

#### Scenario: Complete success

- **WHEN** a `COMPLETE` batch returns `SUCCESS`
- **THEN** the console shows a successful overall outcome

#### Scenario: Complete partial success

- **WHEN** a `COMPLETE` batch returns `PARTIAL`
- **THEN** the console shows a partially successful outcome
- **AND** distinguishes it from both success and failure

#### Scenario: Complete failure

- **WHEN** a `COMPLETE` batch returns `FAILURE`
- **THEN** the console shows a failed overall outcome

#### Scenario: In-progress or incomplete batch has no outcome

- **WHEN** the status is `IN_PROGRESS` or `INCOMPLETE` and `overallOutcome` is
  null
- **THEN** the console explains that an outcome is not defined yet for that
  status
- **AND** does not present success or failure

#### Scenario: Unknown outcome is handled safely

- **WHEN** a future unknown `overallOutcome` value is returned
- **THEN** the console displays the raw value with a neutral fallback
- **AND** does not map it to success

### Requirement: Integrity issues are presented without rejection data

The console SHALL present returned integrity issue codes, counts and optional
detail text, and SHALL NOT display rejection payloads, hashes, broker identity
or internal storage identifiers.

#### Scenario: One integrity issue

- **WHEN** a batch returns an integrity issue
- **THEN** the console shows its code and count
- **AND** shows the optional detail when present

#### Scenario: Multiple integrity issues

- **WHEN** a batch returns multiple issues
- **THEN** the console presents every returned issue
- **AND** preserves the API's order

#### Scenario: No integrity issues

- **WHEN** a batch returns an empty integrity issue list
- **THEN** the console states that no integrity issue was reported
- **AND** does not invent one

#### Scenario: Unknown integrity code is handled safely

- **WHEN** a future unknown integrity code is returned
- **THEN** the console displays the raw code and count with a neutral fallback
- **AND** remains usable

### Requirement: Batch timestamps and missing values

The console SHALL present first/last occurred and first/last received
timestamps when returned, SHALL show explicit not-available values for nulls,
and SHALL NOT fabricate timestamps.

#### Scenario: Timestamps are present

- **WHEN** a batch returns first/last occurred and received timestamps
- **THEN** the console shows readable values with exact stored values available

#### Scenario: Timestamps are null or absent

- **WHEN** a timestamp field is null or omitted by the API
- **THEN** the console shows an explicit not-recorded or not-available value
- **AND** does not substitute the current time or an empty cell

### Requirement: Batch lookup states and accessibility

The batch view SHALL provide loading, empty/not-found, error/retry,
rate-limited and authorization-denied states, and SHALL present status and
counts accessibly.

#### Scenario: Loading batch result

- **WHEN** the batch request is in progress
- **THEN** the console exposes a polite busy indication
- **AND** does not show a previous batch as the current result

#### Scenario: Batch request forbidden

- **WHEN** the API returns 403
- **THEN** the console shows the authorization-denied state
- **AND** does not retry automatically

#### Scenario: Batch request rate limited

- **WHEN** the API returns 429 with a valid `Retry-After`
- **THEN** the console shows the shared rate-limited state with the retry
  window

#### Scenario: Batch request fails

- **WHEN** the API is unreachable or returns an unexpected 5xx
- **THEN** the console shows a sanitized error with retry
- **AND** does not fabricate a batch result

#### Scenario: Keyboard and screen-reader use

- **WHEN** a keyboard or screen-reader user inspects a batch result
- **THEN** the lookup form, status, counts and integrity issues are reachable
  and understandable
- **AND** status is conveyed by text as well as color
