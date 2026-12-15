# Spec Delta

## Purpose

Defines the Persian (Solar Hijri / Jalali) calendar conversion and formatting behavior, interactive Jalali/Gregorian date-time picker controls, and idiomatic Persian security and audit compliance copywriting standards for the read-only audit console.

## ADDED Requirements

### Requirement: Persian calendar conversion and timestamp formatting

The console SHALL provide deterministic bidirectional Solar Hijri (Jalali) and Gregorian calendar conversion including leap years, SHALL format displayed timestamps in the Persian (`persian`) calendar when the active language is Persian (`fa`) and in the Gregorian calendar when English (`en`), and SHALL always preserve the exact stored RFC 3339 UTC instant alongside the formatted value.

#### Scenario: Timestamp renders in Persian calendar when Persian is active

- **WHEN** an event or batch timestamp is rendered with Persian (`fa`) active
- **THEN** the human-readable timestamp uses the Solar Hijri (Jalali) calendar in the operator's timezone
- **AND** the exact stored RFC 3339 UTC string remains visible and copy-verifiable next to it

#### Scenario: Timestamp renders in Gregorian calendar when English is active

- **WHEN** an event or batch timestamp is rendered with English (`en`) active
- **THEN** the human-readable timestamp uses the Gregorian calendar in the operator's timezone
- **AND** the exact stored RFC 3339 UTC string remains preserved

#### Scenario: Leap year and numeral normalization are accurate

- **WHEN** a Jalali date falls on Esfand 30 of a Persian leap year or uses Persian (`۰–۹`) or Arabic-Indic digits
- **THEN** the calendar conversion resolves to the exact corresponding Gregorian date
- **AND** invalid Jalali dates such as Esfand 30 in a non-leap year are rejected locally

### Requirement: Interactive Jalali and Gregorian date-time picker

The console SHALL provide a keyboard-accessible interactive date-time picker for time-range filters that defaults to Solar Hijri (Jalali, Saturday-first RTL grid with Persian month names) in Persian mode and Gregorian in English mode, supports month/year navigation, 24-hour time selection, an optional in-popover calendar toggle, and live UTC preview while honoring `D-M4-03` timezone rules.

#### Scenario: Operator picks a Jalali date and time in Persian mode

- **WHEN** the operator opens a time-range filter while Persian (`fa`) is active and selects a Jalali day and 24-hour time
- **THEN** the control displays the selected Jalali date and time and previews the resolved RFC 3339 UTC instant
- **AND** submitting the filter sends the resolved RFC 3339 UTC timestamp to `/v1/events`

#### Scenario: Operator toggles calendar view inside the picker popover

- **WHEN** the operator activates the in-popover calendar switch between Solar Hijri and Gregorian
- **THEN** the popover grid and selected date update immediately to the chosen calendar system without changing the resolved UTC instant or document language

#### Scenario: Keyboard operation and Escape dismissal

- **WHEN** a keyboard user opens the date-time picker popover, navigates days with arrow keys or pages months, and presses Escape
- **THEN** arrow navigation moves across the calendar grid matching the active layout direction
- **AND** pressing Escape closes the popover and returns focus to the trigger control

#### Scenario: Direct text entry and DST validation

- **WHEN** an operator enters a date-time falling in a timezone spring-forward gap or an ambiguous fall-back overlap
- **THEN** nonexistent local wall times are rejected with an inline validation alert before any API request
- **AND** ambiguous fall-back wall times resolve to the earlier UTC occurrence and display that exact UTC instant

### Requirement: Native Persian UX copywriting and directional isolation

All user-visible copy in Persian (`fa`) mode SHALL use idiomatic, domain-accurate Persian security and audit compliance phrasing free of literal machine-translation artifacts, SHALL never apply uppercase transforms to Persian headings or labels, SHALL keep canonical contract values untranslated, and SHALL isolate LTR technical tokens inside RTL layouts.

#### Scenario: Technical contract values stay untranslated and LTR-isolated

- **WHEN** a Persian (`fa`) view displays event enums, UUIDs, `[REDACTED]`, JSON Pointer paths, JSON keys, ordering tokens, or RFC 3339 UTC timestamps
- **THEN** those values remain in their exact canonical ASCII/English form
- **AND** are rendered with left-to-right directional isolation so punctuation and identifiers are not reordered in RTL

#### Scenario: Persian copy avoids literal translation artifacts

- **WHEN** an operator views authentication notices, explorer filters, event detail sections, batch statuses, or error/empty states in Persian (`fa`)
- **THEN** all labels, descriptions, and guidance use natural Persian administrative terminology consistent across every view
