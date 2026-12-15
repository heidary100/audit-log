# Spec Delta

## ADDED Requirements

### Requirement: Forensic summary strip, side-by-side change comparison, and enhanced JSON inspector

The event detail view SHALL present a top forensic summary strip highlighting classification, source, outcome, and redaction status, SHALL display `change.before` and `change.after` side-by-side on desktop viewports when both exist, and SHALL provide expand-all, collapse-all, and read-only copy controls on structured JSON sections while preserving inert text escaping and `[REDACTED]` indicators.

#### Scenario: Before and after snapshots compare side by side on desktop

- **WHEN** an event detail contains both `change.before` and `change.after` at a desktop viewport
- **THEN** the change section renders them in a two-column comparison layout
- **AND** `change.attempted` continues to render independently without fabricating missing pairs

#### Scenario: Redacted event displays prominent banner and LTR paths

- **WHEN** `redactionApplied` is true on a stored event
- **THEN** the detail view displays a prominent warning banner listing all returned `redactedPaths` in LTR monospace chips
- **AND** renders every `[REDACTED]` value with an explicit masked indicator without reconstructing original values

#### Scenario: JSON inspector expands, collapses, and escapes safely

- **WHEN** an operator uses expand-all or collapse-all on a context, metadata, or change JSON section
- **THEN** nested nodes expand or collapse accordingly
- **AND** string values containing HTML or script-like text remain inert escaped text nodes
