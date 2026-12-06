# Open Decision Register

> **Document status:** Proposed — authoritative list of unresolved
> organizational and technical decisions. Last revised 2026-12-06. No item
> in this register has been decided. Owners are recorded only where an
> existing document names one.

This register replaces the open-question tables previously held in
[mvp-scope.md §5](mvp-scope.md#5-open-questions). The identifiers O1–O8 and
T1–T13 are unchanged. Findings R-*nn* come from the
[2026-12-06 documentation review](reviews/documentation-review-2026-12-06.md)
and have not yet been triaged by the owner.

**Milestones.** Phases follow [development.md §6](development.md#6-phase-map).
"Before production" means before any production use of the service. Where a
milestone is stated in an existing document, the source is cited. Entries
marked *(derived)* are inferred by this register from the affected
component and are open to correction.

**Status values:** Open question · Production blocker (an Open question
that must be resolved before production use).

## 1. Organizational decisions

Decided by the organization, not by engineering
([Phase 1.5 report §8.1](reviews/phase-1.5-resolution.md#81-organizational--not-decided-here)).

| ID | What needs deciding | Why it matters | Affected component | Consequence if unresolved | Needed by | Status |
|---|---|---|---|---|---|---|
| O1 | May product-level readers access only their own events? If yes, scoping uses `producerId` or a registry mapping from it, never `source.product`. | Defines who can read which audit data, including personal data | Query API authorization; Keycloak roles; producer registry | Every holder of the audit-read role reads all products' data | Before production (Phase 1.5 §8.1); preferably before Phase 5, so authorization is built once *(derived)* | **Production blocker** |
| O2 | Must reads of audit data themselves be audited? | Accountability for access to sensitive records | Query API; logging; possibly a new event source | Only operational access logs exist; they are not audit records | Before production (Phase 1.5 §8.1) | **Production blocker** |
| O3 | Legal retention period, compliance or legal holds, data-subject obligations | Determines archive retention, deletion triggers and backup retention | Retention and archival job; backup policy; `ingestion_rejections` retention | Hot deletion and archive expiry cannot be configured safely | Before archival implementation and backup policy (Phase 1.5 §8.1); before any deletion | **Production blocker** |
| O4 | Supported environments; whether production and staging share a deployment or broker | Shapes the registry design, broker vhosts and the `environment` enum | Producer registry; RabbitMQ topology; deployment | Registry and topology may need rework | Registry format by Phase 4 *(derived)*; before production deployment | Open question |
| O5 | Must every producer implement a Transactional Outbox? | Without it, events are lost if a producer crashes between commit and publish, or while backpressured | Producers; end-to-end guarantee | The loss guarantee before the broker is undefined | Before production onboarding of producers (Phase 1.5 §8.1: "production loss guarantees") | **Production blocker** |
| O6 | Maximum batch size and peak event throughput | Capacity sizing, queue bounds, any schema limit on `batch.total` | RabbitMQ `max-length-bytes`; PostgreSQL sizing; event schema | Capacity unknown; a later `maximum` on `batch.total` would be a breaking (major) contract change (R-13) | Before v1 is published to producers *(derived from event-contract.md §7.3)*; before production sizing | Open question |
| O7 | Keycloak realm, client, role names and role-claim placement | Real authorization configuration | Query API auth; Keycloak | The MVP must use a development-only realm | Phase 5 (a development realm suffices earlier; Phase 1.5 §8.1) | Open question |
| O8 | Project license | Publication; `info.license` in OpenAPI | Repository | "All rights reserved" remains in effect | Before any publication | Open question |

## 2. Technical and operations decisions

| ID | What needs deciding | Why it matters | Affected component | Consequence if unresolved | Needed by | Documented decider | Status |
|---|---|---|---|---|---|---|---|
| T1 | Producer-identity mechanism (validated `user_id` or topic authorization by routing-key suffix) and broker account setup; proof by a forged-`user_id` integration test | Everything that relies on `producerId` (batches, conflict detection, authorization, future scoping) depends on it | RabbitMQ; producer registry; topology (topic authorization needs a different binding) | `producerId` is not trustworthy | A development mechanism by Phase 4; final before production ([messaging.md §7](messaging.md#7-producer-identity-at-the-broker), Phase 1.5 §8.2) | Operations | **Production blocker** |
| T2 | Login/logout event source: Keycloak event listener, product self-reporting, or Events API polling | Confirmed requirement with no capture path; a Keycloak listener would itself be a producer needing a broker account (affects T1) | Producers; possibly Keycloak | Only simulated authentication events exist | Before real authentication auditing is claimed *(derived)* | Not documented | Open question |
| T3 | Archive target; whether archived data must be searchable through the API | Archival pipeline design | Archival job; API | Archival cannot be built | Before archival implementation | Not documented | Open question |
| T4 | REST ingestion endpoint for producers without broker access | Producer onboarding options | API; security boundary 1 | RabbitMQ is the only ingestion path | Not blocking the MVP | Not documented | Open question |
| T5 | Sign-off of the HMAC scheme for unresolved identifiers; key management and rotation; extension to the rejection store (R-01) | Typed passwords in username fields | Redaction; secrets management; query by `actorIdentifier` | The MVP implements it subject to sign-off; rotation breaks old lookups | Phase 4 for the design; before production for sign-off ([security.md §5](security.md#5-attempted-identities-of-unresolved-actors), Phase 1.5 §8.2) | Security/privacy | **Production blocker** |
| T6 | Queue capacity (`max-length`, `max-length-bytes`), DLQ TTL and access policy, rejection-storage budgets | Bounded resources; backpressure; raw bodies in the DLQ | RabbitMQ; rejection store | Unbounded growth; the DLQ retention conflicts with audit evidence | Before production (`max-length` is required in production per [messaging.md §3.1](messaging.md#31-at-least-once-dead-lettering-requirements-and-queue-capacity)) | Owner/operations | **Production blocker** |
| T7 | Backup retention policy; RPO and RTO; backup mechanism (R-03) | Disaster recovery; personal data persisting in backups | PostgreSQL operations | Restores can lose acknowledged events; personal-data exposure is undefined | Before production *(derived: retention.md §5)* | Operations | **Production blocker** |
| T8 | Canonical schema `$id` and publication location | Producers need a stable schema reference; bundling must be re-verified when it is set | Event schema; contract CI | The schema has no canonical identifier | Before the schema is published to producers *(derived)* | Operations | Open question |
| T9 | Numeric settings: staleness window, visibility lag, `transaction_timeout` (R-09), retry backoff, ingress size and depth, rejection budgets, alert thresholds | Correct and tunable behaviour | Configuration | Development defaults are used | Development defaults by Phase 4; confirmed before production *(derived)* | Owner/operations | Open question |
| T10 | Toolchain baseline ([development.md §3](development.md#3-toolchain-proposed-baseline-pending-owner-approval)) | Phase 2 scaffolding pins | Build | Phase 2 cannot start | **Phase 2** (Phase 1.5 §8.3) | Owner | Open question |
| T11 | Quantitative NFR targets (latency, availability) | Measurable acceptance; load testing | Whole service | NFR-04 and NFR-05 are not testable | Before load testing or production *(derived)* | Not documented | Open question |
| T12 | Major-version deprecation window | Lifecycle of v1 when v2 arrives | Event contract; producers | No policy when v2 is introduced | Before a second major version | Not documented | Open question |
| T13 | Service and package naming ("centeralize" or "centralize") | Package, image and queue names | Repository; Phase 2 scaffold | Renaming after scaffolding is costlier | Before Phase 2 scaffolding *(derived)* | Owner | Open question |

## 3. Raised by the 2026-12-06 documentation review (untriaged)

Details, evidence and recommendations:
[review record](reviews/documentation-review-2026-12-06.md#3-architecture-findings).

| ID | What needs deciding | Affected component | Consequence if unresolved | Needed by |
|---|---|---|---|---|
| R-01 | Whether rejected parseable payloads must also drop or HMAC an `UNRESOLVED` actor's `identifier` | Rejection store; redaction | Possible plaintext credentials in `ingestion_rejections` | With T5; before production *(derived)* |
| R-02 | Acceptable blast radius of rejection-store exhaustion: global pause, or per-producer budgets, rate limits or queues | Ingestion consumer; RabbitMQ topology; rejection store | One producer can stop audit ingestion organization-wide | Before production *(derived)*; ideally before Phase 4 |
| R-03 | RPO/RTO and backup mechanism; a statement of the post-commit durability boundary | PostgreSQL operations | Undefined loss on restore | With T7 |
| R-04 | Whether attributed rejections are archived together with their batch | Archival job | Batch results change after partial archival | Before archival implementation |
| R-05 | Content-hash input for conflict detection | Persistence; conflict detection | Missed or false `CONFLICTING_EVENT_ID` alerts in edge cases | Phase 3/4 *(derived)* |
| R-06 | Classification rule when the batch unique index fires for an `eventId` that a concurrent transaction just stored | Persistence | False `INTEGRITY_ERROR` batches | Phase 4 (with the `ON CONFLICT` integration test) |
| R-09 | Configuration name, value and startup check for `transaction_timeout` relative to `INGEST_VISIBILITY_LAG_SECONDS` | Configuration; query API | The gap-free pagination guarantee rests on an unconfigured value | Phase 4/5 *(derived)* |
| R-13 | Whether to bound `batch.total` (and similar limits) before v1 is published | Event schema | A later bound is a major version | With O6 |

## 4. Maintenance

- When an item is decided, record the decision (and the ADR, if any) here,
  move the row to a "Decided" table with date and decider, and update every
  document that references it in the same change.
- Do not reuse identifiers.
