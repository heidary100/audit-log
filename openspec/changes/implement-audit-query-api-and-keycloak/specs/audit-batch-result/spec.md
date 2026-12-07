# Spec Delta: Audit Batch Result

## Purpose

Derives a producer-scoped batch result at request time from stored items and
attributed rejections, with explicit completeness, staleness, outcome and
integrity semantics and no stored summary.

## ADDED Requirements

### Requirement: Derived batch endpoint

`GET /v1/producers/{producerId}/batches/{batchId}` SHALL derive the result at
request time from stored items and attributed rejections. No summary row,
counter or mutable table SHALL be added.

#### Scenario: Result is derived on request

- **WHEN** an authorized caller requests a batch known to hot storage
- **THEN** the service computes the result from current stored items and
  attributed rejections
- **AND** returns the canonical `BatchResult` shape

#### Scenario: Repeated requests recompute

- **WHEN** the same batch is requested before and after another item arrives
- **THEN** the later response reflects the newly stored item
- **AND** no stored summary is read or updated

#### Scenario: Batch reads do not mutate

- **WHEN** a batch result is requested
- **THEN** no audit-event or rejection row is created, updated or deleted

### Requirement: Producer-scoped identity

Batches SHALL be namespaced by trusted `producerId` and canonical lowercase
`batchId`. The service SHALL return 404 when neither stored items nor
attributed rejections exist for that pair. Batches of different producers
SHALL never be merged.

#### Scenario: Same batch ID under different producers is isolated

- **WHEN** two producers use the same `batchId`
- **THEN** each producer's result contains only its own items and rejections

#### Scenario: Unknown batch is not found

- **WHEN** neither stored items nor attributed rejections exist for the pair
- **THEN** the service returns 404

#### Scenario: Invalid path values are rejected

- **WHEN** `producerId` or `batchId` does not match its canonical form
- **THEN** the service returns 400

#### Scenario: Batch is not derived from claimed source

- **WHEN** a batch is requested for a trusted `producerId`
- **THEN** attribution uses the stored trusted identity and parsed `batchId`
- **AND** never `source.product`

### Requirement: Declared total and completeness

`declaredTotal` SHALL be the single distinct `batchTotal` across stored items,
or null when there are no items or the values disagree. A batch SHALL be
COMPLETE only when every sequence 0..declaredTotal−1 is stored exactly once
and no integrity issue exists.

#### Scenario: Complete batch observes every position

- **WHEN** all sequences from 0 through `declaredTotal−1` are stored once
- **THEN** status is COMPLETE
- **AND** `missingCount` is 0
- **AND** `integrityIssues` is empty

#### Scenario: Missing items prevent completeness

- **WHEN** at least one declared sequence is absent and no integrity issue
  exists
- **THEN** status is not COMPLETE

#### Scenario: Disagreeing totals are not a declared total

- **WHEN** stored items carry more than one distinct `batchTotal`
- **THEN** the batch is an integrity error
- **AND** `declaredTotal` is null

#### Scenario: No items yields no declared total

- **WHEN** a batch has attributed rejections but no stored items
- **THEN** `declaredTotal` is null
- **AND** the result has no normal outcome

### Requirement: Status and overall outcome

For a non-integrity batch with fewer observed items than declared, status SHALL
be IN_PROGRESS when the newest stored item's `receivedAt` is within
`BATCH_STALE_AFTER_SECONDS` of database request time, otherwise INCOMPLETE.
`overallOutcome` SHALL be non-null only for COMPLETE.

#### Scenario: Recent partial batch is in progress

- **WHEN** observed items are fewer than declared and the newest item is
  recent
- **THEN** status is IN_PROGRESS
- **AND** `overallOutcome` is null

#### Scenario: Stale partial batch is incomplete

- **WHEN** observed items are fewer than declared and the newest item is older
  than the staleness window
- **THEN** status is INCOMPLETE
- **AND** `overallOutcome` is null

#### Scenario: Complete success

- **WHEN** a complete batch has no failed items
- **THEN** `overallOutcome` is SUCCESS

#### Scenario: Complete failure

- **WHEN** a complete batch has no successful items
- **THEN** `overallOutcome` is FAILURE

#### Scenario: Complete partial success

- **WHEN** a complete batch has both successful and failed items
- **THEN** `overallOutcome` is PARTIAL

### Requirement: Staleness boundary

`BATCH_STALE_AFTER_SECONDS` SHALL be a positive integer at startup. An item
whose age equals the configured window SHALL still count as within it; an item
older than the window SHALL not.

#### Scenario: Boundary is inclusive

- **WHEN** the newest item's age equals `BATCH_STALE_AFTER_SECONDS`
- **THEN** the batch is IN_PROGRESS, not INCOMPLETE

#### Scenario: Invalid configuration fails startup

- **WHEN** `BATCH_STALE_AFTER_SECONDS` is missing, non-integer or not positive
- **THEN** startup fails with a clear configuration error

### Requirement: Integrity issues

Any applicable integrity issue SHALL produce INTEGRITY_ERROR and
`overallOutcome` null. The six codes are INCONSISTENT_DECLARED_TOTAL,
INCONSISTENT_SOURCE, OBSERVED_EXCEEDS_DECLARED, DUPLICATE_SEQUENCE,
SEQUENCE_OUT_OF_RANGE and REJECTED_ITEMS.

#### Scenario: Inconsistent declared total

- **WHEN** stored items disagree on `batchTotal`
- **THEN** INCONSISTENT_DECLARED_TOTAL is reported

#### Scenario: Inconsistent source

- **WHEN** stored items disagree on claimed product or environment
- **THEN** INCONSISTENT_SOURCE is reported

#### Scenario: Observed exceeds declared

- **WHEN** stored items outnumber the declared total
- **THEN** OBSERVED_EXCEEDS_DECLARED is reported

#### Scenario: Duplicate sequence

- **WHEN** a duplicate batch sequence rejection is attributed to the batch
- **THEN** DUPLICATE_SEQUENCE is reported

#### Scenario: Out-of-range sequence

- **WHEN** an out-of-range batch sequence rejection is attributed
- **THEN** SEQUENCE_OUT_OF_RANGE is reported

#### Scenario: Other attributed rejection

- **WHEN** any other rejection is attributed to the batch
- **THEN** REJECTED_ITEMS is reported

#### Scenario: Integrity error has no normal result

- **WHEN** at least one integrity issue applies
- **THEN** status is INTEGRITY_ERROR
- **AND** `overallOutcome` is null
- **AND** `integrityIssues` contains at least one issue with a positive count

#### Scenario: Issue order is deterministic

- **WHEN** multiple integrity issues apply
- **THEN** their order is stable across repeated requests

### Requirement: Integrity issue counts

Each integrity issue SHALL carry the count used to detect it: distinct declared
totals, distinct source pairs, excess observed items, duplicate rejections and
stored duplicates, out-of-range rejections and stored rows, or other attributed
rejections.

#### Scenario: Declared-total count is distinct totals

- **WHEN** stored items disagree on `batchTotal`
- **THEN** the INCONSISTENT_DECLARED_TOTAL count equals the number of distinct
  totals

#### Scenario: Source count is distinct source pairs

- **WHEN** stored items disagree on claimed source
- **THEN** the INCONSISTENT_SOURCE count equals the number of distinct
  product/environment pairs

#### Scenario: Excess count is observed minus declared

- **WHEN** observed items exceed a single declared total
- **THEN** the OBSERVED_EXCEEDS_DECLARED count equals the excess item count

#### Scenario: Duplicate count includes rejections and stored duplicates

- **WHEN** duplicate sequences are detected
- **THEN** the DUPLICATE_SEQUENCE count includes the attributed rejection count
  and any defensively detected stored duplicate count

#### Scenario: Out-of-range count includes rejections and stored rows

- **WHEN** out-of-range sequences are detected
- **THEN** the SEQUENCE_OUT_OF_RANGE count includes the attributed rejection
  count and any defensively detected stored out-of-range count

#### Scenario: Rejected-items count is other attributed rejections

- **WHEN** other rejections are attributed to the batch
- **THEN** the REJECTED_ITEMS count equals their count

### Requirement: Attributed rejections

Only rejections with a valid parsed `batchId` and matching trusted `producerId`
SHALL participate. Unattributable rejections SHALL NOT prove
INTEGRITY_ERROR and SHALL NOT be exposed as batch items.

#### Scenario: Attributed duplicate is included

- **WHEN** a rejection has the requested producer and batch and reason
  DUPLICATE_BATCH_SEQUENCE
- **THEN** the batch reports DUPLICATE_SEQUENCE

#### Scenario: Attributed other rejection is included

- **WHEN** a rejection has the requested producer and batch and another reason
- **THEN** the batch reports REJECTED_ITEMS

#### Scenario: Unrecognized attributed reason is included

- **WHEN** an attributed rejection carries an unrecognized reason
- **THEN** the batch reports REJECTED_ITEMS
- **AND** the rejection is not ignored

#### Scenario: Unattributable rejection is excluded

- **WHEN** a rejection has no recoverable batch ID or a different producer
- **THEN** it does not affect the requested batch
- **AND** the requested batch is derived only from its stored items and
  attributable rejections

### Requirement: Counts and timestamps

`observedCount` SHALL count stored items. `succeededCount` and `failedCount`
SHALL partition `observedCount` by outcome. `missingCount` SHALL be
`declaredTotal − observedCount` when declared is known and not exceeded, else
null. Timestamps SHALL be the first and last stored item values, or null.

#### Scenario: Counts partition observed items

- **WHEN** a batch result is returned
- **THEN** `succeededCount + failedCount = observedCount`
- **AND** each count is non-negative

#### Scenario: Missing count is derived

- **WHEN** `declaredTotal` is known and not exceeded
- **THEN** `missingCount` is `declaredTotal − observedCount`

#### Scenario: Unknown or exceeded declared total has no missing count

- **WHEN** `declaredTotal` is null or observed items exceed it
- **THEN** `missingCount` is null

#### Scenario: Timestamps cover only stored items

- **WHEN** stored items exist
- **THEN** `firstOccurredAt`/`lastOccurredAt` and
  `firstReceivedAt`/`lastReceivedAt` are the minimum and maximum stored values
- **AND** they are null when no item is stored

### Requirement: Response conformance and non-disclosure

The response SHALL conform to the canonical `BatchResult` schema and SHALL NOT
expose ingestion-rejection payloads, hashes, broker identities, internal row
ids or rejection detail beyond the defined codes and counts.

#### Scenario: Response validates against the contract

- **WHEN** a batch result is returned
- **THEN** it validates against the canonical `BatchResult` schema
- **AND** the status-specific invariants hold

#### Scenario: Rejection evidence is not exposed

- **WHEN** a batch result includes integrity issues
- **THEN** only the defined code and count appear
- **AND** the optional `detail` field is absent in M3
- **AND** no rejected payload, hash or broker identity appears

### Requirement: Batch authorization scope

The batch endpoint SHALL require the same bearer token and audit-read role as
event queries. In M3, global access is limited to local development with
synthetic data; production startup fails closed until product-level
authorization is approved. The path `producerId` SHALL NOT be inferred from
`source.product`.

#### Scenario: Unauthorized batch request is refused

- **WHEN** a request lacks a valid token or the audit-read role
- **THEN** the batch is not derived
- **AND** the response is 401 or 403 as defined by the authentication
  capability

#### Scenario: Development global caller queries a producer

- **WHEN** `NODE_ENV=development` and `AUDIT_READ_SCOPE=global`
- **THEN** the batch result for the requested local synthetic `producerId` is
  returned
- **AND** product-level scoping is not claimed

#### Scenario: Production batch access fails closed

- **WHEN** production starts without approved product-level authorization
- **THEN** the batch endpoint is not served
- **AND** no unrestricted batch-read guarantee is claimed
