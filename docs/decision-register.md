# Open Decision Register

> **Document status:** Proposed — authoritative list of open and decided
> organizational and technical decisions. Last revised 2026-12-07. R-05 and
> C-06 are the decided register items; the M2 specification decisions
> C-01–C-03, C-07–C-10, and the M3 specification decisions C-11–C-15 are
> also recorded in §4. All other items remain open. Owners are recorded only
> where an existing document names one.

This register replaces the open-question tables previously held in
[mvp-scope.md §5](mvp-scope.md#5-open-questions). The identifiers O1–O8 and
T1–T13 are unchanged. Findings R-*nn* come from the
[2026-12-06 documentation review](reviews/documentation-review-2026-12-06.md);
R-05 and C-06 have been decided and moved to §4, and the remaining findings
are untriaged by the owner.

**Milestones.** Phases follow [development.md §6](development.md#6-phase-map).
"Before production" means before any production use of the service. Where a
milestone is stated in an existing document, the source is cited. Entries
marked *(derived)* are inferred by this register from the affected
component and are open to correction.

**Status values:** Open question · Production blocker (an Open question
that must be resolved before production use) · Decided (see §4).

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
| T5 | Sign-off of the HMAC scheme for unresolved identifiers; key management and rotation; extension to the rejection store (R-01) | Typed passwords in username fields | Redaction; secrets management; future identifier lookup | HMAC storage/sign-off remains open; M3 removes identifier search from v1; rotation would break old lookups | Phase 4 for the design; before production for sign-off ([security.md §5](security.md#5-attempted-identities-of-unresolved-actors), Phase 1.5 §8.2) | Security/privacy | **Production blocker** |
| T6 | Queue capacity (`max-length`, `max-length-bytes`), DLQ TTL and access policy, rejection-storage budgets | Bounded resources; backpressure; raw bodies in the DLQ | RabbitMQ; rejection store | Unbounded growth; the DLQ retention conflicts with audit evidence | Before production (`max-length` is required in production per [messaging.md §3.1](messaging.md#31-at-least-once-dead-lettering-requirements-and-queue-capacity)) | Owner/operations | **Production blocker** |
| T7 | Backup retention policy; RPO and RTO; backup mechanism (R-03) | Disaster recovery; personal data persisting in backups | PostgreSQL operations | Restores can lose acknowledged events; personal-data exposure is undefined | Before production *(derived: retention.md §5)* | Operations | **Production blocker** |
| T8 | Canonical schema `$id` and publication location | Producers need a stable schema reference; bundling must be re-verified when it is set | Event schema; contract CI | The schema has no canonical identifier | Before the schema is published to producers *(derived)* | Operations | Open question |
| T9 | Numeric settings: staleness window, visibility lag, `transaction_timeout` (R-09), cursor TTL, OIDC clock tolerance/JWKS cache, throttle, retry backoff, ingress size and depth, rejection budgets, alert thresholds | Correct and tunable behaviour | Configuration | Development defaults are used | Development defaults by Phase 4; explicit production values before production *(derived)* | Owner/operations | Open question |
| T10 | Toolchain baseline ([development.md §3](development.md#3-toolchain-proposed-baseline-pending-owner-approval)) | Phase 2 scaffolding pins | Build | Phase 2 cannot start | **Phase 2** (Phase 1.5 §8.3) | Owner | Open question |
| T11 | Quantitative NFR targets (latency, availability) | Measurable acceptance; load testing | Whole service | NFR-04 and NFR-05 are not testable | Before load testing or production *(derived)* | Not documented | Open question |
| T12 | Major-version deprecation window | Lifecycle of v1 when v2 arrives | Event contract; producers | No policy when v2 is introduced | Before a second major version | Not documented | Open question |
| T13 | Service and package naming ("centeralize" or "centralize") | Package, image and queue names | Repository; Phase 2 scaffold | Renaming after scaffolding is costlier | Before Phase 2 scaffolding *(derived)* | Owner | Open question |

## 3. Raised by the 2026-12-06 documentation review (untriaged except owner-approved R-05 and C-06)

Details, evidence and recommendations:
[review record](reviews/documentation-review-2026-12-06.md#3-architecture-findings).

| ID | What needs deciding | Affected component | Consequence if unresolved | Needed by |
|---|---|---|---|---|
| R-01 | Whether rejected parseable payloads must also drop or HMAC an `UNRESOLVED` actor's `identifier` | Rejection store; redaction | Possible plaintext credentials in `ingestion_rejections` | With T5; before production *(derived)* |
| R-02 | Acceptable blast radius of rejection-store exhaustion: global pause, or per-producer budgets, rate limits or queues | Ingestion consumer; RabbitMQ topology; rejection store | One producer can stop audit ingestion organization-wide | Before production *(derived)*; ideally before Phase 4 |
| R-03 | RPO/RTO and backup mechanism; a statement of the post-commit durability boundary | PostgreSQL operations | Undefined loss on restore | With T7 |
| R-04 | Whether attributed rejections are archived together with their batch | Archival job | Batch results change after partial archival | Before archival implementation |
| R-06 | Classification rule when the batch unique index fires for an `eventId` that a concurrent transaction just stored | Persistence | False `INTEGRITY_ERROR` batches | Phase 4 (with the `ON CONFLICT` integration test) |
| R-09 | Configuration name, value and startup check for `transaction_timeout` relative to `INGEST_VISIBILITY_LAG_SECONDS` | Configuration; query API | The gap-free pagination guarantee rests on an unconfigured value | Phase 4/5 *(derived)* |
| R-13 | Whether to bound `batch.total` (and similar limits) before v1 is published | Event schema | A later bound is a major version | With O6 |

## 4. Decided

**R-05 — Owner-approved for M2/v1 persistence semantics, 2026-12-06.**

**C-06 — Owner-approved broker maximum message size for M2, 2026-12-06.**

| ID | Decision | Decided by | Date | Residual / notes |
|---|---|---|---|---|
| R-05 | **Owner-approved for M2/v1 persistence semantics.** The event content hash is calculated after normalization, validation, redaction and unresolved-identifier removal. Differences exclusively in values removed or masked by this processing are treated as equivalent. The first successfully persisted event remains authoritative. | Repository owner | 2026-12-06 | The service cannot detect differences exclusively in values removed by redaction. A deny-list change can also alter the hash of a redelivered original payload and produce a false conflict; that operational residual is documented. This decision does not approve HMAC storage, close T5, or create a guarantee that every difference in the original producer payload is detectable. It does not change any ADR status. |
| C-06 | **Owner-approved broker maximum message size for M2.** RabbitMQ `max_message_size` is `1048576` bytes (1 MiB). It is a broker-level setting, not a per-queue or per-vhost setting. The application event limit remains 65,536 bytes; a 65,537-byte body is delivered and rejected by application validation, and a body above 1 MiB is refused by the broker before delivery. | Repository owner | 2026-12-06 | The 64 KiB–1 MiB interval is delivered and rejected by the application; it is not claimed to be pre-delivery enforced. The Compose/RabbitMQ configuration change is deferred to implementation. T6 remains open. No ADR status changes. |

**M2 specification decisions (owner-authorized 2026-12-06).** These are
implementation-scope decisions recorded here for traceability; they do not
change any ADR or resolve an unrelated open item.

- **C-01 — least-privilege broker accounts:** `audit-bootstrap` provisions
  topology/accounts only; `audit-producer-dev` publish-only;
  `audit-consumer-dev` consume-only; runtime never uses administrator
  credentials; no account carries `impersonator`.
- **C-02 — idempotent rejection identity:** stable SHA-256 rejection key with
  `audit-rejection:v1`, tagged length-prefixed principal/message ID and
  raw-body SHA-256; `reason` excluded; unique key, `ON CONFLICT DO NOTHING`,
  new-row-only budget increments and duplicate acknowledgement after durable
  confirmation.
- **C-03 — canonicalization:** exact `canonicalize@5.1.0` with strict parsing
  before canonicalization; no bespoke JCS; duplicate keys, invalid UTF-8, lone
  surrogates, invalid JSON and non-finite values rejected first.
- **C-07 — coverage boundary:** all first-party production backend source
  files under `apps/api/src` are in the 100% coverage input; `apps/api/test/
  support` and `apps/api/scripts` are non-production thin CLI/test wrappers
  outside the production runtime input; no production source file is excluded,
  and no coverage-ignore directive or threshold reduction is permitted.
- **C-08 — topology verification split:** the operator/bootstrap management
  verifier checks exchange/queue properties, arguments, DLX/DLQ configuration
  and bindings before consumer startup; the runtime consumer performs
  existence-only passive checks with no management permission and never
  mutates topology.
- **C-09 — hard-budget recovery:** operator raises the configured budget and
  recreates the consumer process; startup recalculates existing usage and
  resumes only if the new limits permit; no runtime control API, automatic
  deletion, automatic increase or auto-resume.
- **C-10 — rejection byte budget:** cumulative original raw rejected-body
  bytes (`bodySize`) plus a separate row count; not physical database
  storage footprint. Duplicates increment neither counter.

**M3 specification decisions (owner-authorized 2026-12-07).** These are
development-only decisions recorded for traceability. They do not close the
corresponding O1/O2/O7/T5 production questions in §1–§2, do not change any ADR
status, and do not authorize production use.

- **C-11 — O1 development-only global read access:** for M3, global
  `audit.read` access is permitted only with `NODE_ENV=development`,
  `AUDIT_SYNTHETIC_DATA_ONLY=true`, and loopback database, issuer, explicit
  JWKS (if configured) and broker hosts. Missing attestation or non-loopback
  infrastructure fails startup. The attestation is an operator assertion; the
  service cannot prove local data is synthetic. Production startup fails
  closed until a product-level authorization model is approved. O1 remains a
  production blocker; no production authorization guarantee is claimed.
- **C-12 — O2 no read-audit events in M3:** M3 generates no read-audit events.
  Operational logs are limited to method, route template, status and duration;
  metrics use bounded resource/status/outcome, authentication-failure and
  rate-limit labels. Neither is an accountability audit trail; O2 remains a
  production blocker.
- **C-13 — O7 development Keycloak realm:** M3 uses a local, clearly labelled
  development-only Keycloak realm, client and role mapping. Production realm,
  client, role names and claim placement remain operations-owned and open;
  production startup refuses development defaults and placeholders.
- **C-14 — T5 identifier-search deferral:** the unsupported
  `actorIdentifier` query filter is removed from the unpublished v1 OpenAPI
  and query API. No raw, plaintext or keyed identifier search is exposed.
  HMAC identifier storage, sign-off, key management and rotation remain open;
  a future T5-approved change must add those and the contract together before
  identifier lookup can be claimed.
- **C-15 — M3 cursor signing:** cursors are versioned, opaque
  HMAC-SHA256-signed tokens carrying a 1–64-character key identifier from
  `[A-Za-z0-9._-]`, ordering, keyed filter fingerprint, public event anchor,
  exact sort timestamp, issue time and expiry. Signing and fingerprint use distinct domain prefixes over
  the configured key. `AUDIT_CURSOR_HMAC_KEY` is canonical base64 decoding to at
  least 32 bytes of cryptographically random key material, stored only in the
  ignored local `.env` for development, with no hardcoded or fallback key.
  The optional previous key meets the same decoded-length rule; active/previous
  key IDs and material are distinct. Verification is constant-time. A
  configurable TTL applies. New cursors use the active key; the previous key is
  accepted only until outstanding cursors expire during rotation. Generated
  cursors stay within the contract's 512-character limit. Invalid, expired,
  tampered or unknown-key cursors return 400. Both documented sorting modes use
  the same semantics. Production key management remains operations-owned; no
  production secret-management infrastructure is specified or invented.

## 5. Maintenance

- When an item is decided, record the decision (and the ADR, if any) here,
  move the row to a "Decided" table with date and decider, and update every
  document that references it in the same change.
- Do not reuse identifiers.
