# Spec Delta

## ADDED Requirements

### Requirement: Batch count summary tiles and proportional partition bar

The batch result view SHALL present the five contract counts (`declaredTotal`, `observedCount`, `succeededCount`, `failedCount`, `missingCount`) as tabular-numeral summary tiles accompanied by a proportional partition bar derived strictly from the returned counts, SHALL never invent a total when `declaredTotal` is null, and SHALL display batch timestamps in the active locale calendar with exact UTC values.

#### Scenario: Partition bar reflects returned counts without inventing totals

- **WHEN** a batch result has valid integer `observedCount`, `succeededCount`, `failedCount`, and optional `declaredTotal`/`missingCount`
- **THEN** the visual partition bar reflects only the returned succeeded, failed, and missing proportions relative to the returned total
- **AND** when `declaredTotal` or `missingCount` is null, the tile displays the explicit not-determined state without fabricating a bar segment for missing items

#### Scenario: Batch timestamps show Persian or Gregorian dates with UTC

- **WHEN** first/last occurred and received timestamps are returned for a batch
- **THEN** each timestamp displays in the active locale calendar alongside the exact stored RFC 3339 UTC string
- **AND** null or absent timestamps continue to display explicit not-recorded/null states
