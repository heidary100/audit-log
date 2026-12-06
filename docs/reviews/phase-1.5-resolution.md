# Phase 1.5 Resolution Report — Semantic Review of the Architecture Baseline

> **Historical record (note added 2026-12-06).** This report describes the
> repository as it was at the end of Phase 1.5 and is not updated
> afterwards. Its status tags (`[BRIEF]`, "Directed") and its branch
> reference (`develop`) predate the current
> [status vocabulary](../README.md#status-vocabulary). The work now lives on
> `master`. The open questions in §8 are maintained
> in the [decision register](../decision-register.md). Later findings are
> recorded in the
> [2026-12-06 documentation review](documentation-review-2026-12-06.md).

- **Date:** 2026-12-05
- **Branch:** `develop` (nothing committed; see §9)
- **Status of all decisions:** *Proposed*. Decisions marked **Directed** were
  instructed by the developer during Phase 1.5; they are recorded as such but
  are not organizational approvals. No ADR is Accepted.

## 1. Summary

The Phase 1 baseline was structurally sound but had six blocking defects:
an OpenAPI file that fails OpenAPI 3.1 validation; operational paths that
resolved under `/v1`; a self-contradictory versioning policy; a failure-handling
rule that would dead-letter the whole backlog during a database outage; a
batch summary that could report `SUCCESS` for 2 of 150 items, merged batches
across products and contradicted the append-only privilege model; and a
retention anchor that was simultaneously "decided" and "open" and was
controlled by producer input.

All six are resolved in the documentation and contracts. Independent
inspection found further defects the earlier review did not mention —
notably that `format: uuid` admits several spellings of one UUID (defeating
deduplication), that producers without `mandatory` lose unroutable messages
silently, that closing a channel to "pause" consumes the quorum-queue
delivery budget, and that a placeholder `$id` breaks single-file OpenAPI
bundling. The contracts now pass strict, multi-tool validation (§6).

Eight organizational questions remain open and block nothing in Phase 2
scaffolding, but several block production readiness (§8).

## 2. Inputs and evidence base

| Input | Notes |
|---|---|
| Repository at `763d568` + uncommitted Phase 1 work | 27 files read in full (list in §7.1) |
| Developer's summary of an earlier read-only Phase 1.5 review | Treated as review input, reconciled item by item (§4.1); the original report was not available |
| Developer directions (Phase 1.5) | Batch derivation, `receivedAt` anchor, stored-event envelope |
| RabbitMQ 4.x documentation (docs version 4.4): *Validated User-ID*, *Quorum Queues*, *Publishers* | Fetched 2026-12-05; quotes used in F-11, F-25, F-26 |
| Original project brief | **Not in the repository.** `[BRIEF]` tags were assigned in Phase 1 and could not be re-verified |
| Baseline validation of the unmodified contracts | Ajv 8.20.0 + Redocly 2.87.0 (§6.1) |

## 3. Method

1. Read every file; baseline-validated the unmodified contracts with real
   validators and negative probes.
2. Listed independent findings with file/line evidence (pre-change line
   numbers below refer to the Phase 1 files).
3. Reconciled every finding of the earlier review against the files.
4. Verified broker behaviour the design depends on against RabbitMQ docs.
5. Rewrote contracts first, validated, then aligned prose and ADRs.
6. Re-validated from a clean working directory and swept for stale
   statements and broken links.

## 4. Findings

### 4.1 Reconciliation with the earlier Phase 1.5 review

| # | Earlier finding | Verdict | Evidence (Phase 1) and resolution |
|---|---|---|---|
| P-01 | Versioning contradiction | **Accepted, modified** | Schema `schemaVersion` was `const "1.0"` with root `additionalProperties:false`, while ADR-0007 promised additive minors and data-model §5 claimed unknown fields were "preserved in metadata". Resolved with an exact per-minor representation in one file per major, consumer-first rollout and fail-closed rejection (D-01, F-03) — not merely "major files + fail closed" |
| P-02 | Producer identity / product authorization | **Accepted, modified** | Nothing recorded who published. Resolved with a broker-enforced `producerId` (D-08). Modification: RabbitMQ validates `user_id` only *if set* and does not add it, so the service must reject messages without it and forbid the `impersonator` tag; topic authorization is an alternative; proof by integration test |
| P-03 | Incomplete batches | **Accepted, extended** | `BatchOverallOutcome` had no incomplete state (openapi L210-212). Now `IN_PROGRESS` / `INCOMPLETE` (stale) / `COMPLETE` / `INTEGRITY_ERROR`; outcome null unless complete (D-05) |
| P-04 | Retry semantics | **Accepted, modified** | messaging §5.2 retried then dead-lettered DB outages. Now five outcome classes and a pause procedure whose mechanics come from the quorum-queue docs: `basic.nack` with requeue (not counted from 4.3), never deliberate channel closure (counted) (D-09, D-12) |
| P-05 | Producer atomicity / outbox | **Accepted** | Not addressed in Phase 1. Outbox recommended; mandate left **open** (O5). Also added: `mandatory` publishing (F-25) |
| P-06 | Strict schema behaviour | **Accepted** | Rationale documented (event-contract §7.2); false "preserved in metadata" claim removed |
| P-07 | Batch uniqueness `(producer, batchId, sequence)` | **Accepted, modified** | Enforced by a partial unique index. Modification: a violating message becomes a recorded rejection (masked payload retained) and an integrity issue on the batch, rather than a silent drop or raw DLQ entry |
| P-08 | Backup vs. archive | **Accepted** | retention.md §5 table |
| P-09 | Actor type/ID consistency | **Accepted, extended** | Schema conditionals; additionally a successful authentication cannot have an `UNRESOLVED` actor |
| P-10 | Entity optionality | **Accepted, modified** | ENTITY events require an `entity` object (type always known; `id` nullable); AUTH events forbid `entity` and `change` (FR-04) |
| P-11 | UTC normalization | **Accepted, modified** | Accept any RFC 3339 offset (with mandatory `T`), normalize to UTC µs on storage — rather than rejecting non-`Z` producers |
| P-12 | Missing redaction flag | **Accepted, modified** | Phase 1 referenced "redaction flags" (event-contract L40) with no column. Now `redactionApplied` + `redactedPaths` as **RFC 6901 JSON Pointers** (the directed example used dot paths, which are ambiguous for keys containing dots, and `actor.context.password` is not a contract path) |
| P-13 | Error-message length policy | **Accepted** | security.md L67-68 "truncates" contradicted NFR-07; now reject at 1,000 chars everywhere |
| P-14 | OpenAPI codes, security, readiness | **Accepted** | 400/429/default added, problem+json, explicit `security: []` on operational endpoints, readiness = PostgreSQL only with rationale |
| P-15 | Hot-window query behaviour | **Accepted** | No query-time cut-off; archived data not served (retention §3) |
| P-16 | Stable pagination | **Accepted, extended** | Tie-breaker alone is insufficient: concurrent transactions can commit out of `receivedAt` order. Added a visibility horizon bounded by transaction timeouts (D-17) |
| P-17 | Migration privileges | **Accepted** | `audit_migrator` / `audit_app` / `audit_archiver`; `DATABASE_MIGRATION_URL` |
| P-18 | Batch reconciliation | **Accepted** | Derivation algorithm (data-model §4); failed items must emit events (F-33) |
| P-19 | Monitoring incomplete batches | **Accepted** | Gauges from a periodic read-only job |
| P-20 | Failed-login actor stays unresolved | **Accepted** | Producer rule in event-contract §4; the schema can enforce only the converse (SUCCESS ⇒ resolved) |
| P-21 | Binary event outcomes | **Confirmed** | Already correct; regression test added (`PARTIAL` on an event is rejected) |
| P-22 | Ack after persistence; DB-enforced dedupe | **Confirmed, extended** | Ack now also follows commit of a rejection row |
| P-23 | No exactly-once claim | **Confirmed** | Terminology tightened (F-21) |
| Q-a | DLQ redaction | **Accepted, modified** | Classified rejections no longer go to the broker DLQ at all: masked/hash-only rows in `ingestion_rejections`, then ack. The broker DLQ remains a crash-loop safety net and may hold raw bodies — residual risk, restricted access (F-12) |
| Q-b | Conflicting duplicate IDs | **Accepted** | `contentHash` = SHA-256 over RFC 8785 canonical JSON of the canonical event, compared with `producerId` |
| Q-c | Failed-login identifiers | **Accepted** | Keyed HMAC proposal, plaintext not stored; requires security/privacy sign-off (T5) |
| Q-d | Incremental pagination by receipt | **Accepted** | `order=receivedAt.asc` |
| Q-e | Mask vs. remove; size rules | **Accepted** | Mask with `"[REDACTED]"`; reject, never truncate |
| Q-f | Terminology | **Accepted** | "at-least-once delivery; each `eventId` is stored at most once" |

**No finding of the earlier review was rejected.** Phase 1 positions that
were rejected are listed in §5.2.

**FR-10 check (directed):** the only wording requiring a persisted
"batch summary **record**" is Phase 1's own `requirements.md` FR-10, tagged
`[BRIEF]`. The brief is not in the repository and the handover describes the
need as "bulk operations with partial success". No evidence that a stored row
is mandated was found; FR-10 was reworded and the tag annotated. **If the
original brief says otherwise, D-05 must be revisited.**

### 4.2 Independent findings

Severity: **B** blocker, **I** important, **M** minor.

| ID | Sev | Finding | Evidence (Phase 1) | Resolution |
|---|---|---|---|---|
| F-01 | B | OpenAPI invalid under 3.1: `nullable` used 6× | openapi L263-264, L303, L308-310; Redocly: 6 `struct` errors | Type arrays; validated (§6) |
| F-02 | B | Server URL `…/v1` put health at `/v1/health/*`, contradicting api.md `/health/*`; `/metrics` (FR-15) absent | openapi L11; api.md L27-28 | Unversioned server; `/v1` in paths; `/metrics` added |
| F-03 | B | Versioning contradiction | schema L7, L20; ADR-0007 L20-21; data-model L114-116 | D-01, D-02 |
| F-04 | B | DB outage dead-letters backlog | messaging L77-79 | D-09, D-12 |
| F-05 | B | Batch outcome without incomplete state | openapi L210-212 | D-05 |
| F-06 | B | Free-text `batchId` merges batches across products | schema L258-262; data-model L77 | UUID + producer namespace (D-06, D-07) |
| F-07 | B | Stored summary needs UPDATE, contradicting "INSERT/SELECT only" | security L40-41 vs data-model L88, L102 | Derived results; no mutable tables (D-05, D-18) |
| F-08 | B | Retention anchor both decided and open; producer-controlled | retention L19-20 vs ADR-0009 L20-21, mvp Q5 | `receivedAt` (D-15) |
| F-09 | I | Schema accepted events violating brief rules | Baseline probes: AUTH+entity, AUTH+change, SUCCESS+error, UNRESOLVED+id, USER+null id all accepted | Conditionals (D-04); 40 located negative tests |
| F-10 | I | Different content under an existing `eventId` silently acknowledged | data-model L105-106 | D-10 |
| F-11 | I | No trusted producer identity; any publisher can claim any product | security L11-22; schema `source` | D-08, ADR-0012 |
| F-12 | I | Invalid messages dead-lettered raw, before redaction | messaging L74-76 with pipeline order architecture L77-79 | Rejection store (D-09) |
| F-13 | I | Redaction underspecified: remove *or* mask; flag without column; truncation vs rejection | security L63-68; event-contract L40 | D-13 |
| F-14 | I | Attempted identifier may be a typed password | schema `actor.identifier` L151-155 | D-14 (sign-off open) |
| F-15 | I | Loss between producer commit and publish unaddressed | messaging §7 | Outbox recommended; O5 |
| F-16 | I | Cannot find failed logins by attempted username; missing 400/429/default; `422` in prose only; errors not `application/problem+json` | openapi L62-65, L108-128, L321-341; api.md L76-77 | `actorIdentifier`/`actorType`/`producerId`/`received*` filters; full response set |
| F-17 | I | `StoredEvent` was a loose hand copy of the event schema (e.g. `change` untyped, OAS 3.0 keywords) | openapi L214-283 | Envelope + `$ref` (D-16) |
| F-18 | I | Load stated as requests/hour (A2) but used as events/hour | requirements L13 vs L54; ADR-0001 L9; messaging L115 | Wording corrected; peak and batch size → O6 |
| F-19 | I | No migration role despite append-only privileges | .env.example L21 | D-18 |
| F-20 | I | `occurredAt` cursor misses late events | api.md L49-51 | D-17 |
| F-21 | M | "effectively-once storage" wording | messaging L69-70 | D-21 |
| F-22 | I | `format: uuid` accepts uppercase and `urn:uuid:` — one UUID, several stored strings → deduplication bypass | Ajv probe (§6.1) | Lowercase canonical pattern (D-03) |
| F-23 | M | `format: date-time` accepts a space separator; "UTC" stated but offsets accepted without a normalization rule | Ajv probe; event-contract L27 | Pattern + normalization (D-03) |
| F-24 | I | A placeholder `$id` changes the base URI of embedded refs: the single-file bundle has unresolvable refs | Clean 2×2 experiment (§6.3) | `$id` removed until operations assigns one (D-20) |
| F-25 | I | Without `mandatory`, unroutable messages are discarded | RabbitMQ *Publishers*; messaging L59-60 only required confirms | `mandatory` required |
| F-26 | I | Channel/connection termination with unacked messages increments quorum delivery count; `basic.nack` requeue does not from 4.3 | RabbitMQ *Quorum Queues* | Pause procedure; broker ≥ 4.3 (D-11, D-12) |
| F-27 | I | Backup and archive not distinguished | retention.md | retention §5 |
| F-28 | M | Readiness scope undocumented | openapi L171 | Documented: DB only |
| F-29 | M | Hot-window query behaviour undefined | retention L82-83 | retention §3 |
| F-30 | M | No visibility of stuck batches | messaging L110-111 | Gauges |
| F-31 | M | Redocly's default example validation produces false positives on 2020-12 conditionals and reports example failures only as warnings | §6.3 | CI config recommendation (development.md §4, Appendix A) |
| F-32 | I | Phase 1 done-criterion "parses as valid YAML" passed a contract with 6 errors | development.md L69-70 | Done-criteria rewritten |
| F-33 | I | Batch total optional and no rule that failed items emit events | schema L268-272; event-contract §5 | `total` required; failed and aborted items emit events (D-06) |
| F-34 | I | Future read scoping could be based on the body's `source.product` | security L30-32 | Scoping must use `producerId` (O1 remains open) |
| F-35 | M | `REDACTION_ENABLED` switch allowed disabling a mandatory control | .env.example L45 | Removed (D-13) |
| F-36 | M | Broker queue/DLQ depth assigned to the service's metrics | ADR-0010 L13-15 | From RabbitMQ's exporter (D-22) |
| F-37 | M | Archival could split a batch across hot and archive | retention L14-15 | Batch-together rule |
| F-38 | M | Minor contract looseness: no `actor.id` length, free-form `ipAddress`, unconstrained `error.code`, no operationIds | schema L142-145, L241-245, L210-214; Redocly warnings | Tightened |

## 5. Decisions

### 5.1 Decision register

| ID | Decision | Basis | Where |
|---|---|---|---|
| D-01 | One schema file per major; `schemaVersion` enum lists supported minors; per-minor conditionals forbid newer fields on older declarations; consumer-first rollout; unsupported versions fail closed into the rejection store | Proposed | event-contract §7, ADR-0007 |
| D-02 | Keep `additionalProperties:false`; never claim to preserve rejected fields | Proposed | event-contract §7.2 |
| D-03 | Canonical lowercase UUID pattern; RFC 3339 with `T` + offset, normalized to UTC µs | Proposed | schema `$defs` |
| D-04 | Schema-enforced: category↔action/entity/change; actor type↔id; SUCCESS⇒no error; AUTH SUCCESS⇒resolved actor | Proposed | schema `allOf` |
| D-05 | Batch result derived at query time; no stored summary; four statuses; outcome only when complete | **Directed** | ADR-0008, data-model §4 |
| D-06 | `batchId` UUID; `sequence` + `total` required; every item incl. failures emits an event; aborted items emit `BATCH_ABORTED` failures | **Directed** (UUID, total) / Proposed (abort rule) | event-contract §6 |
| D-07 | Batch namespace `(producerId, batchId)`; unique `(producerId, batchId, sequence)`; violations → rejection + integrity issue | **Directed** (namespace) / Proposed (handling) | data-model §2-3 |
| D-08 | `producerId` only from a broker-enforced mechanism; registry authorizes claimed product/environment; mechanism choice open | Proposed | ADR-0012, security §2 |
| D-09 | Five ingestion outcome classes; classified rejections stored masked/hash-only and acked; broker DLQ only as safety net | Proposed | messaging §5 |
| D-10 | Conflict detection: `contentHash` (SHA-256, RFC 8785) + `producerId` | Proposed | data-model §5 |
| D-11 | Quorum queue, delivery limit 20, at-least-once dead-lettering (`reject-publish`), confirms + `mandatory`, RabbitMQ ≥ 4.3 | Proposed | messaging §3-4 |
| D-12 | Outage pause: cancel consumer, `nack` requeue, no deliberate channel close, backoff probe | Proposed | messaging §6 |
| D-13 | Redaction: key-based, free-form objects, mask with `"[REDACTED]"`, JSON-Pointer record, reject-not-truncate, no value scanning claim, not switchable | Proposed | security §4 |
| D-14 | `UNRESOLVED` identifiers stored only as keyed HMAC | Proposed — **needs sign-off (T5)** | security §5 |
| D-15 | Retention: 90 days from `receivedAt`; batches archived together; no query cut-off; backup ≠ archive | **Directed** (anchor) / Proposed (rest) | retention, ADR-0009 |
| D-16 | Stored-event envelope; OpenAPI references the event schema; internal id not exposed | **Directed** | api §3, openapi |
| D-17 | Two orderings; `receivedAt.asc` with visibility horizon > max ingest transaction | Proposed | api §4 |
| D-18 | Roles `audit_migrator` / `audit_app` (INSERT/SELECT) / `audit_archiver`; no mutable tables | Proposed | data-model §6, ADR-0006 |
| D-19 | Canonical `event` jsonb + typed projections; `ingestion_rejections` table | Proposed | data-model, ADR-0002 |
| D-20 | No `$id` until operations assigns one; re-verify bundling then | Proposed | schema description, ADR-0007 |
| D-21 | Guarantee wording fixed everywhere | Proposed | messaging §2 |
| D-22 | Metric set; broker metrics from the broker | Proposed | messaging §9, ADR-0010 |
| D-23 | Contract CI: Ajv strict + fixtures, Redocly with committed config, bundle lint, cross-contract checks | Proposed | development §4 |
| D-24 | Producer clock skew measured (`receipt_lag`), never a rejection reason | Proposed | messaging §9 |

### 5.2 Phase 1 positions rejected or superseded

| Phase 1 position | Why rejected |
|---|---|
| Stored `batch_summaries` with upserted counters | Mutable state, privilege conflict, no incomplete state (F-05, F-07) |
| Retention anchored on `occurredAt` + late-arrival grace | Producer-controlled deletion timing (F-08) |
| Unknown fields "preserved in metadata" | Impossible under the schema; false claim (F-03) |
| Broker retry + DLQ for transient failures and invalid messages | Dead-letters backlog in outages; raw secrets in DLQ (F-04, F-12) |
| Service "truncates" error details | Contradicted reject-not-truncate (F-13) |
| `REDACTION_ENABLED` flag | Mandatory control must not be switchable (F-35) |
| `422` status | No semantic-validation case distinct from 400 on read endpoints |
| Placeholder `$id` | Breaks bundling (F-24) |
| `/v1/batches/{batchId}` | Not producer-namespaced (F-06) |

## 6. Validation

### 6.1 Baseline (unmodified Phase 1 contracts)

- Ajv strict compile: OK; 4/4 embedded examples valid; **10 of 13
  negative probes wrongly accepted** (F-09, F-06, F-23, F-38).
- `format: uuid` accepted `3F6E…` and `urn:uuid:3f6e…`; `format: date-time`
  accepted `2026-12-05 09:41:00Z` (F-22, F-23).
- Redocly lint: **6 errors** (`nullable`), 8 warnings (F-01).

### 6.2 Final results (2026-12-05, clean working directory, explicit config)

Tools: Node v24.21.0, Ajv 8.20.0 (`Ajv2020`, `strict: true`, `allErrors`),
ajv-formats 3.0.1, @redocly/cli 2.87.0. Installed in a session scratch
directory, **not** in the repository.

| # | Check | Result |
|---|---|---|
| 1 | Event schema compiles under Ajv 2020-12 strict mode | OK |
| 2 | Event schema suite: 7 embedded examples, 8 boundary positives, 40 negatives each asserted to fail **at the intended instance path**, 6 minor-version simulation cases | **61 passed, 0 failed** |
| 3 | Redocly lint of the source OpenAPI (recommended + Appendix A config) | **valid, 0 errors**; 4 warnings: `info-license` (license is O8), `operation-4xx-response` ×3 on `/health/live`, `/health/ready`, `/metrics` (no meaningful 4xx) |
| 4 | Redocly bundle | all external `$ref`s resolved (0 remaining) |
| 5 | Redocly lint of the bundle | **valid, 0 errors**; 25 warnings (the 4 above + 21 `no-unused-components` duplicates created by the bundler) |
| 6 | Cross-contract suite (Ajv, independent of Redocly): all 10 component schemas compile strict with the external event schema; 5 OpenAPI examples validate; 17 negative envelope/batch cases rejected; 17 query/path parameters proven to reference the same event-schema definitions as the event fields; enum and grammar alignment; versioning, security, response-set and media-type conventions; reference model of the batch-derivation algorithm (10 scenarios + 404) producing contract-valid results | **88 passed, 0 failed** |
| 7 | Linter sensitivity: 3 defects planted in a copy (IN_PROGRESS reported as SUCCESS; nested event with UNRESOLVED actor id; `redactionApplied` with no paths) | **6 errors reported — all 3 caught** |
| 8 | Markdown relative links and anchors | 77 checked, 0 broken |
| 9 | Stale-statement sweep (summary tables, grace rule, truncation, `nullable`, `effectively-once`, `/v1/batches`, `events/hour`, `REDACTION_ENABLED`) | Remaining hits are intentional references to the removed items |

Selected cases proven by the suite: a 2-of-150 batch is rejected by the
`BatchResult` schema if reported as `SUCCESS` or `COMPLETE`; a `1.0` event
carrying a `1.1`-only field is rejected; a `1.2` event fails closed; an
uppercase or URN-prefixed `eventId` is rejected; `error.message` of 1,001
characters is rejected; server metadata smuggled into `event` is rejected.

### 6.3 Tooling findings, including a correction made during this phase

- **Strict mode found contract defects in the new OpenAPI:** five
  conditionals constrained arrays/objects without a `type`; fixed.
- **Bundling:** with the placeholder `$id`, the bundled file contained refs
  such as `#/components/schemas/entity` that resolve against
  `https://example.invalid/…` (9 errors when example validation is at error
  severity). Without `$id`: 0 errors. Clean 2×2 matrix:

  | `$id` | Redocly config | Source lint | Bundle lint |
  |---|---|---|---|
  | absent | default | 99+ false-positive example warnings | no errors (example checks only warn) |
  | absent | Appendix A | clean | **clean** |
  | present | default | false positives | appears clean (errors downgraded to warnings) |
  | present | Appendix A | clean | **9 errors** |

- **Correction:** mid-phase I briefly concluded that the `$id` alone caused
  the false positives and that the default Redocly config sufficed. That was
  wrong: Redocly silently auto-discovers `redocly.yaml` in the working
  directory, so the "default" run had used the custom config. The clean
  matrix above (explicit config, empty working directory) is the
  authoritative result, and development.md warns about the auto-discovery.
- **Harness note:** Ajv `addSchema(schema, key)` does not provide a base URI
  the way a file loader does; the cross-contract suite emulates sibling
  files under one base URI.

### 6.4 Reproduction

```bash
# outside the repository
mkdir validators && cd validators && npm init -y && npm i ajv@8 ajv-formats@3 @redocly/cli@2.87.0
# Appendix A saved as /path/redocly.yaml; run from an empty directory:
npx redocly lint  <repo>/docs/schemas/openapi.v1.yaml --config /path/redocly.yaml
npx redocly bundle <repo>/docs/schemas/openapi.v1.yaml --config /path/redocly.yaml --ext json -o bundle.json
npx redocly lint  bundle.json --config /path/redocly.yaml
```

The Ajv suites (`test-event-schema.mjs`, `test-cross-contract.mjs`) live in
the session scratch directory and are proposed for inclusion as contract
tests in Phase 2; they were deliberately not added to the repository because
this phase excludes scaffolding.

## 7. Files

### 7.1 Inspected

`README.md`, `.gitignore`, `.env.example`, `docs/README.md`,
`docs/requirements.md`, `docs/event-contract.md`, `docs/architecture.md`,
`docs/security.md`, `docs/data-model.md`, `docs/api.md`,
`docs/messaging.md`, `docs/retention.md`, `docs/mvp-scope.md`,
`docs/development.md`, `docs/adr/0001` … `0011`,
`docs/schemas/event.v1.schema.json`, `docs/schemas/openapi.v1.yaml`.

### 7.2 Changed

| File | Change |
|---|---|
| `docs/schemas/event.v1.schema.json` | Rewritten: versioning `$defs`, canonical identifier patterns, conditionals, required batch fields, tightened limits, 7 examples, `$id` removed |
| `docs/schemas/openapi.v1.yaml` | Rewritten: valid 3.1, unversioned server, envelope with `$ref` to event schema, producer-scoped batch result, orderings, filters, full response sets, problem+json, `/metrics`, examples |
| `docs/event-contract.md`, `docs/data-model.md`, `docs/messaging.md`, `docs/security.md`, `docs/retention.md`, `docs/api.md`, `docs/architecture.md`, `docs/mvp-scope.md` | Rewritten to the Phase 1.5 baseline |
| `docs/requirements.md` | 20 targeted edits (A2, A4, A6, new A13, FR-05/09/10/12/13/16/18, new FR-19–21, NFR-01/03/06/07/10, glossary) |
| `docs/development.md` | Broker/PostgreSQL notes, contract-test and done-criteria rewrite, phase map |
| `docs/README.md`, `README.md` | Status, index, layout, open questions |
| `.env.example` | Migration URL, delivery limit, registry path, depth limit, HMAC key (empty), batch/visibility settings; `REDACTION_ENABLED` removed |
| `docs/adr/0002, 0003, 0006, 0007, 0008, 0009` | Decision text revised + Phase 1.5 revision section; still Proposed |
| `docs/adr/0001, 0004, 0005, 0010` | Targeted revisions + revision section; still Proposed |
| `docs/adr/0012-trusted-producer-identity.md` | **New**, Proposed |
| `docs/reviews/phase-1.5-resolution.md` | **New** (this report) |

Unchanged: `.gitignore`, `docs/adr/0011`. Nothing was deleted. ADR-0008
keeps its filename (`…-batch-summary.md`) to avoid a rename; its title
reflects the new decision.

## 8. Remaining open questions and blockers

### 8.1 Organizational — not decided here

| # | Question | Blocks |
|---|---|---|
| O1 | Product-level read scoping (would use `producerId`) | Production authorization model |
| O2 | Auditing of audit-data reads | Production; MVP proposes operational access logs only |
| O3 | Legal retention, compliance holds | Archival implementation; backup policy |
| O4 | Supported environments; shared vs. separate deployments/brokers | Registry design, environment enum |
| O5 | Mandatory Transactional Outbox for producers | Production loss guarantees |
| O6 | Maximum batch size, peak throughput | Capacity, `max-length-bytes`, schema `maximum` on `total` |
| O7 | Keycloak realm/client/roles and claim placement | Phase 5 (a dev realm suffices before) |
| O8 | License | Publication; `info.license` |

### 8.2 Operations / technical

T1 producer-identity mechanism and broker accounts (**blocks production
trust in `producerId`**); T2 login/logout source; T3 archive target and
searchability; T4 REST ingestion; T5 HMAC sign-off and key rotation
(**blocks D-14**); T6 DLQ TTL/access, queue bound; T7 backup policy; T8
canonical `$id`; T9 numeric settings; T10 toolchain pins; T11 NFR targets;
T12 major deprecation window; T13 naming. Details in
[mvp-scope.md §5](../mvp-scope.md#5-open-questions).

### 8.3 Blockers for Phase 2

None in the documentation. Phase 2 needs the developer's approval of this
baseline (or of specific ADRs) and the toolchain pins (T10). Phase 4 must
begin with the broker integration tests named in messaging.md (forged
`user_id`, nack/delivery-count behaviour, `ON CONFLICT` arbitration).

### 8.4 Residual risks accepted in the design

- Secrets under innocuous keys or in free text are not detected (no value
  scanning).
- The broker safety-net DLQ can hold raw bodies.
- Connection losses consume delivery budget (limit 20 provides headroom).
- Producer-side loss without an outbox.
- Backups retain deleted personal data until expiry.

## 9. Git state at the end of Phase 1.5

See the developer-facing summary accompanying this report; no commit,
branch change or push was made.

## Appendix A — proposed `redocly.yaml` for Phase 2 CI

```yaml
extends:
  - recommended
rules:
  no-invalid-media-type-examples:
    severity: error
    allowAdditionalProperties: true
  no-invalid-schema-examples:
    severity: error
    allowAdditionalProperties: true
```

`allowAdditionalProperties: true` does not weaken the contract: closedness is
declared explicitly where it matters (`additionalProperties: false`
throughout the event schema), and response objects are intentionally open
for backward-compatible additions.
