# ADR-0007: Versioned, language-independent, strict JSON event contract

- **Status:** Proposed (architect working baseline; developer approval pending). Revised in Phase 1.5 — the revision is a proposal, not an approval.
- **Date:** 2026-12-05 (revised 2026-12-05, Phase 1.5)

## Context

Products in different stacks produce events that must be validated and kept
for years; the contract must evolve without breaking producers or readers.
Phase 1 promised additive minor versions while the schema accepted only
`"1.0"` and rejected unknown properties.

## Decision

- One canonical **JSON Schema (draft 2020-12) file per major version**;
  each major has its own routing key.
- `schemaVersion` is `MAJOR.MINOR`; the schema's `$defs/schemaVersion` enum
  lists the supported minors of that major.
- **Strict:** `additionalProperties: false` everywhere, so unreviewed fields
  cannot bypass redaction review or drift silently.
- A minor version adds optional fields, adds its value to the enum, and adds
  conditionals forbidding its new fields on events declaring older minors —
  each event is validated against exactly the minor it declares.
- **Consumer-first rollout:** the service supports `1.N` before producers
  emit it; all minors of a supported major stay supported.
- **Fail closed:** an unsupported version is recorded as a rejection
  (redacted payload kept for reprocessing after upgrade) and never stored as
  a valid event. The service never claims to preserve fields it rejects.
- Canonical identifier forms are part of the contract (lowercase UUID
  pattern; RFC 3339 with `T` and offset, normalized to UTC on storage).
- Globally unique, producer-generated `eventId`.
- No `$id` until operations assigns the canonical one (a placeholder `$id`
  broke OpenAPI bundling).

## Consequences

- **Positive:** exact per-minor validation; safe rollouts; contracts are
  reviewable diffs; embedded examples double as fixtures.
- **Negative:** every new field needs a version bump and a
  service-first deployment; producers that upgrade early see rejections
  until the service catches up.

## Alternatives considered

- Protobuf/Avro + registry: rejected for the initial version.
- Schema-less JSON: rejected.
- Lenient schemas (`additionalProperties: true`) or "preserve unknown fields
  in metadata": rejected — unredacted data and silent drift.
- One file per minor version: rejected — duplicates the whole schema per
  minor; the conditional approach keeps one reviewable file per major.

## Phase 1.5 revision

Findings F-03, F-22, F-23, F-24 (docs/reviews/phase-1.5-resolution.md);
policy detailed in docs/event-contract.md §7.
