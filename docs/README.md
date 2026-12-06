# Documentation Index

Central index for the Admin Audit Logging Service documentation set.

## How to read these documents

Every document distinguishes:

- **[BRIEF]** — supplied as part of the project brief / architect baseline.
- **[INFERRED]** — derived from the brief; not an original confirmed
  requirement. Must be confirmed before implementation depends on it.
- **[PROPOSED]** — a working proposal for developer review, not yet approved.
- **[DECIDED]** — an explicitly made decision (none of the Phase 1 or
  Phase 1.5 decisions have received final developer approval yet; Phase 1.5
  decisions directed by the developer are recorded as such but remain
  Proposed until approval).
- **[OPEN]** — an unresolved question that blocks part of the design.

## Documents

| File | Status | Summary |
|---|---|---|
| [requirements.md](requirements.md) | Proposed | Assumptions, functional/non-functional requirements, glossary |
| [event-contract.md](event-contract.md) | Proposed | Event taxonomy, rules, examples |
| [schemas/event.v1.schema.json](schemas/event.v1.schema.json) | Proposed | Canonical JSON Schema (2020-12) for event v1 |
| [architecture.md](architecture.md) | Proposed | System context, components, data flows |
| [security.md](security.md) | Proposed | Trust boundaries, redaction policy, threats |
| [data-model.md](data-model.md) | Proposed | Tables, indexes, constraints |
| [api.md](api.md) | Proposed | REST query API design |
| [schemas/openapi.v1.yaml](schemas/openapi.v1.yaml) | Proposed | OpenAPI 3.1 contract for the query API |
| [messaging.md](messaging.md) | Proposed | RabbitMQ topology and delivery semantics |
| [retention.md](retention.md) | Proposed | 90-day hot retention + verified archival |
| [mvp-scope.md](mvp-scope.md) | Proposed | Demo scope, acceptance criteria, deferred items |
| [development.md](development.md) | Proposed | Repository conventions and local environment plan |
| [adr/](adr/) | Proposed | Architecture decision records (0001–0012) |
| [reviews/phase-1.5-resolution.md](reviews/phase-1.5-resolution.md) | Review record | Phase 1.5 findings, decisions, validation evidence |

## Maintenance rules

1. The JSON Schema and OpenAPI files are the **canonical contracts**; the
   OpenAPI file references the JSON Schema instead of copying it.
   Prose documents describe and explain them; when they disagree, the
   machine-readable file is treated as correct until a decision changes both.
2. Any architecture decision is recorded as an ADR **before** code relies on
   it. ADRs are small, one decision per file.
3. When a decision changes, update the ADR (status `Superseded`) and the
   affected documents in the same change.
4. Documents use RFC 2606 hosts (`example.invalid`, `example.com`) and never
   contain real URLs, realms, or credentials.
5. Requirements carry their source tag (`[BRIEF]`, `[INFERRED]`, …) so that
   provenance is never lost.
