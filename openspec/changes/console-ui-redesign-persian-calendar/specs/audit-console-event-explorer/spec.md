# Spec Delta

## ADDED Requirements

### Requirement: Localized explorer timestamps and active filter display

The event explorer table and active filter summary SHALL display occurred timestamps and active time-range filter chips in the active locale calendar (Solar Hijri in Persian, Gregorian in English) with the exact RFC 3339 UTC instant preserved for verification, while never displaying `actor.identifier` or placing a cursor in the URL.

#### Scenario: Explorer table shows localized occurred timestamp and exact UTC

- **WHEN** stored audit events are rendered in the explorer table
- **THEN** each row's occurred column presents the localized date and time in the active calendar alongside the exact RFC 3339 UTC timestamp
- **AND** `actor.identifier` is never rendered in the table

#### Scenario: Active time filter chip shows localized range with exact UTC reference

- **WHEN** a `from`, `to`, `receivedFrom`, or `receivedTo` filter is active
- **THEN** the active filter chip displays the localized date/time in the active calendar and keeps the canonical UTC instant inspectable
- **AND** removing the chip clears that parameter and returns to the first page

### Requirement: Ergonomic two-tier filter workbench with quick presets

The event explorer filter form SHALL organize controls into a primary time/classification tier and an expandable advanced tracing tier covering all 20 OpenAPI query parameters, SHALL provide quick relative time presets and segmented page-size presets (`25`, `50`, `100`, `200`) alongside custom `1–200` input, and SHALL keep all filter labels programmatically accessible.

#### Scenario: Operator applies a relative time preset

- **WHEN** the operator selects a quick time preset such as last 15 minutes, last hour, last 24 hours, last 7 days, or today
- **THEN** the `from` and `to` controls populate in the active local calendar and timezone
- **AND** submitting the form sends the resolved RFC 3339 UTC bounds to `GET /v1/events`

#### Scenario: Operator selects a page-size preset or enters a custom limit

- **WHEN** the operator chooses a segmented preset (`25`, `50`, `100`, `200`) or types a custom integer between `1` and `200`
- **THEN** the page size input reflects that exact value and sends it on apply
- **AND** values outside `1–200` continue to be rejected inline before any API request
