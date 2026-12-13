# Documentation Index

Documentation for the Admin Audit Logging Service. The architecture and
documentation baseline is **Proposed**. The **M1 foundation is implemented
and was accepted by the repository owner on 2026-12-06**
([acceptance record](reviews/m1-foundation-acceptance-2026-12-06.md)); **M2
ingestion is implemented and was accepted for development/synthetic scope on
2026-12-07**; **M3 query/authentication is accepted for development/synthetic
scope** ([acceptance record](reviews/m3-final-acceptance-2026-12-08.md)); the
**M4 read-only console is implemented and was accepted by the owner and
ChatGPT for development/synthetic-data scope on 2026-12-08**
([final acceptance record](reviews/m4-final-acceptance-2026-12-08.md)); the M4
OpenSpec change is archived and its five capabilities are synchronized into
`openspec/specs/`. The event/batch query endpoints and console work only
against the isolated development stack. Acceptance is not production-readiness approval and
approves no ADR. All ADRs remain Proposed.

## Start here

**[technical-team-review.md](technical-team-review.md)** is the entry point.
It covers the problem, the architecture, failure handling, security, the
open decisions and the questions for the team in one document, and links to
the detailed specifications below.

### Reading paths

| Role | Suggested order |
|---|---|
| Everyone | [Technical-team review](technical-team-review.md) → [decision register](decision-register.md) |
| Technical lead / architect | → [ADRs](adr/) → [architecture](architecture.md) → [requirements](requirements.md) |
| Backend engineer | → [event contract](event-contract.md) → [messaging](messaging.md) → [data model](data-model.md) → [API](api.md) → [development](development.md) |
| Infrastructure / operations | → [messaging](messaging.md) → [retention](retention.md) → [development §2–3](development.md#2-local-environment-plan-next-phases) |
| Security / privacy | → [security](security.md) → [retention](retention.md) → [event contract §4](event-contract.md#4-actor-rules-schema-enforced) |

## Status vocabulary

Every document uses these labels with exactly these meanings:

| Label (full) | Inline tag | Meaning |
|---|---|---|
| **Confirmed requirement** | `[CONFIRMED]` | Explicitly established by the project brief or the organization |
| **Proposed** | `[PROPOSED]` | Recommended technical approach awaiting approval |
| **Approved** | `[APPROVED]` | Explicitly approved by the owner or organization. *Nothing is Approved yet.* |
| **Open question** | `[OPEN]` | Requires more information or a decision |
| **Assumption** | `[ASSUMPTION]` | Temporary premise used to make progress; must be confirmed before implementation depends on it |
| **Production blocker** | `[BLOCKER]` | A condition that must be resolved before production use |

Supporting terms:

- **Owner-directed** describes provenance: the repository owner set the
  direction during Phase 1.5. Such decisions remain **Proposed** until
  approved.
- **ADR status** uses the standard ADR lifecycle: Proposed, Accepted,
  Superseded. All 12 ADRs are Proposed.

**About `[CONFIRMED]`:** the original project brief is not in the
repository. Items tagged `[CONFIRMED]` were recorded from the brief in
Phase 1 and have not been re-verified since. The owner is asked to confirm
them.

**Legacy tags (before 2026-12-06):**

| Legacy tag | Current tag |
|---|---|
| `[BRIEF]` | `[CONFIRMED]` |
| `[INFERRED]` | `[ASSUMPTION]` |
| `[DECIDED]` | `[APPROVED]` |
| "Directed" | owner-directed (still Proposed) |

The [Phase 1.5 report](reviews/phase-1.5-resolution.md) is a historical
record and keeps the legacy tags.

## Documents

**Authority** names the document that is the source of truth for a topic.
Other documents summarize and link to it.

| File | Authoritative for | Status |
|---|---|---|
| [technical-team-review.md](technical-team-review.md) | Nothing (summary and entry point) | Proposed |
| [decision-register.md](decision-register.md) | Open organizational and technical decisions (O1–O8, T1–T13, R-items) | Proposed |
| [requirements.md](requirements.md) | Baseline premises, functional and non-functional requirements, glossary | Proposed |
| [schemas/event.v1.schema.json](schemas/event.v1.schema.json) | **Canonical** event contract v1 (JSON Schema 2020-12) | Proposed |
| [event-contract.md](event-contract.md) | Explanation of the event contract; versioning policy; batch rules | Proposed |
| [architecture.md](architecture.md) | Container view, internal modules, data flows | Proposed |
| [messaging.md](messaging.md) | RabbitMQ topology, delivery semantics, ingestion outcomes, outage handling, producer duties, metrics | Proposed |
| [security.md](security.md) | Trust boundaries, producer identity, redaction, roles, threats, residual risks | Proposed |
| [data-model.md](data-model.md) | Tables, constraints, insert flow, batch derivation algorithm, database roles | Proposed |
| [schemas/openapi.v1.yaml](schemas/openapi.v1.yaml) | **Canonical** query API contract (OpenAPI 3.1) | Proposed |
| [api.md](api.md) | Explanation of the API: orderings, visibility horizon, errors | Proposed |
| [retention.md](retention.md) | Hot retention, archival design, backup versus archive | Proposed |
| [mvp-scope.md](mvp-scope.md) | MVP scope, acceptance criteria, deferred features | Proposed |
| [development.md](development.md) | Repository conventions, local environment, toolchain, testing, phase map | Proposed |
| [console-production-handoff.md](console-production-handoff.md) | Console production image/server contract for the DevOps handoff | Proposed |
| [deployment/devops-handoff.md](deployment/devops-handoff.md) | Image, identity, mount, health, network and DevOps handoff contract for Phase 2 | Proposed |
| [deployment/production-ingestion-blockers.md](deployment/production-ingestion-blockers.md) | Production-ingestion blocker designs and recommendations (T1, M1, M4/O1, O2, A3, A5, T6, T14, T5, continuous drift) | Proposed |
| [deployment/staging-readiness.md](deployment/staging-readiness.md) | Synthetic-data staging acceptance checklist and stop conditions | Proposed |
| [adr/](adr/) | Architecture decision records 0001–0012 | Proposed (all) |
| [reviews/phase-1.5-resolution.md](reviews/phase-1.5-resolution.md) | Phase 1.5 findings (F-*nn*), decisions (D-*nn*), validation evidence | Historical record |
| [reviews/documentation-review-2026-12-06.md](reviews/documentation-review-2026-12-06.md) | Findings R-*nn*, documentation changes, external verification | Review record |
| [reviews/m1-foundation-acceptance-2026-12-06.md](reviews/m1-foundation-acceptance-2026-12-06.md) | M1 acceptance: scope, independent reviews, verification, production blockers | Historical record |
| [reviews/m4-final-acceptance-2026-12-08.md](reviews/m4-final-acceptance-2026-12-08.md) | M4 acceptance: scope, coverage, real expiry evidence, reviews, archive/sync, production blockers | Historical record |
| [reviews/phase2-baseline-and-preservation-2026-12-13.md](reviews/phase2-baseline-and-preservation-2026-12-13.md) | Phase 2 baseline, protected-resource and preservation evidence | Evidence record |
| [reviews/phase2-peer-review-remediation-2026-12-13.md](reviews/phase2-peer-review-remediation-2026-12-13.md) | Phase 2 reconciliation matrix for the 13 December review labels | Evidence record |
| [reviews/phase2-owner-authorization-2026-12-13.md](reviews/phase2-owner-authorization-2026-12-13.md) | Phase 2 runtime owner authorization | Evidence record |
| [reviews/console-owner-authorization-2026-12-13.md](reviews/console-owner-authorization-2026-12-13.md) | Console production/i18n owner authorization | Evidence record |

## Maintenance rules

1. The JSON Schema and OpenAPI files are the **canonical contracts**. The
   OpenAPI file references the JSON Schema instead of copying it. When prose
   and a contract disagree, the contract is treated as correct until a
   decision changes both.
2. Each topic has one authoritative document (table above). Other documents
   summarize in a sentence or two and link to it; they do not restate it.
3. Any architecture decision is recorded as an ADR **before** code relies on
   it, one decision per file. When a decision changes, update the ADR
   (status `Superseded` where applicable), the
   [decision register](decision-register.md) and the affected documents in
   the same change.
4. Use the status vocabulary above. Never use the labels interchangeably.
5. Use RFC 2606 hosts (`example.invalid`, `example.com`) only. Never include
   real URLs, realms or credentials.
6. Diagrams are Mermaid, must parse, and must show proposed or future
   components as such.
