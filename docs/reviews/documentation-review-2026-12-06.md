# Documentation Review for Technical-Team Presentation (2026-12-06)

- **Date:** 2026-12-06
- **Branch:** `master` at `98ea744` (uncommitted
  changes; nothing staged, committed or pushed)
- **Scope:** an editorial and architectural review of the whole
  documentation set, plus a new entry document for the technical team.
  This is a documentation milestone: **no architecture decision was made or
  changed, no contract was modified, and every ADR remains Proposed.**

## 1. Summary

The Phase 1–1.6.2 baseline is technically careful. Its main weaknesses were
presentational:

- There was no entry point shorter than about 3,700 lines.
- Status vocabulary was inconsistent (`[BRIEF]`, `[INFERRED]`, `[DECIDED]`,
  "Directed", "developer approval").
- ADRs varied in structure and lacked rationale, security and dependency
  sections.
- Several statements had gone stale since Phase 1.5.

These are corrected. The review also found three **important** and several
**minor** architectural issues ([§3](#3-architecture-findings)). They are
documented and left for owner decision because each would change a design
rule, not clarify one.

## 2. Method

1. Read every repository file in full: 29 files, including both contracts
   and the Phase 1.5 report.
2. Checked repository facts that the documents assert (branches, upstream
   tracking) with `git`.
3. Re-checked the vendor behaviours the failure-handling design depends on
   against official documentation on 2026-12-06 ([§5](#5-external-verification)).
4. Recorded findings, then edited prose and ADRs. The contracts were not
   edited.
5. Validated links, anchors, Mermaid syntax, contract integrity and ADR
   status ([§6](#6-validation)).

## 3. Architecture findings

Severity: **I** = important (affects a guarantee or security property),
**M** = minor. "Left for owner" means the document records the gap, but the
design rule is unchanged.

| ID | Sev | Finding | Evidence | Impact | Recommendation | Disposition |
|---|---|---|---|---|---|---|
| R-01 | I | HMAC protection for an `UNRESOLVED` actor's attempted identifier applies only to accepted events. Rejection masking is key-based (deny-list) and does not cover `actor.identifier`, so a parseable rejected authentication event (for example an unsupported version or an unauthorized product) retains the identifier in plaintext. | event-contract.md §4 ("the service does not store `identifier` in plaintext"); security.md §4.1, §5; data-model.md §3; messaging.md §5.2 | Possible plaintext credentials (a password typed into a username field) in `ingestion_rejections` | When `actor.type` is `UNRESOLVED`, or cannot be determined, drop or HMAC `/actor/identifier` in rejected payloads as well; decide together with T5 | Left for owner; gap stated in security.md §5 and the decision register |
| R-02 | I | The rejection store has a global budget, and exhausting it pauses the single shared consumer. One faulty or malicious producer can therefore stop ingestion for every producer and push `reject-publish` backpressure to every product. | security.md §4.1 items 2–4; messaging.md §5.2, §6; data-model.md §3.1 | Organization-wide audit outage triggered by one producer; possible impact on admin operations of products without an outbox | Decide the acceptable blast radius explicitly. Options to evaluate: per-producer rejection budgets or rate limits, broker-side per-account limits, per-producer queues | Left for owner/technical team; stated in security.md §4.1 and the decision register |
| R-03 | I | Durability after acknowledgement depends entirely on PostgreSQL. A restore to an earlier point loses acknowledged events that the broker no longer holds. No RPO, RTO or backup mechanism is documented. | messaging.md §2; retention.md §5; NFR-02 | Undefined permanent audit loss in a disaster-recovery scenario | Define RPO and RTO; choose a mechanism (for example continuous WAL archiving / PITR, or replication); state the boundary in the guarantee | Boundary stated as a fact in messaging.md §2 and retention.md §5; decision left for operations (T7) |
| R-04 | M | The batch-together archival rule covers stored items but not rejections attributed to the batch. If those age out first, the batch result can change (for example from `INTEGRITY_ERROR` to `COMPLETE`). | retention.md §2; data-model.md §4 | Inconsistent historical batch results (archival is not in the MVP) | Archive attributed rejections with their batch, or exclude them from derivation once archived | Left for owner; listed in retention.md §8 |
| R-05 | M | `contentHash` is computed over the canonical event *after* redaction and identifier removal. Deliveries that differ only in masked values or in the unresolved identifier hash identically, and a deny-list change between deliveries yields different hashes for identical messages. | data-model.md §2, §5; architecture.md §4 step 3.5 | Missed or false `CONFLICTING_EVENT_ID` alerts in edge cases; stored data is unaffected | Decide the hash input (for example include the identifier HMAC; record the deny-list version). A hash over unredacted content has its own exposure | Left for owner; listed in data-model.md §7 |
| R-06 | M | Under concurrent processing of two copies of the same batch item, the non-arbiter unique index on `(producerId, batchId, batchSequence)` may raise a unique violation before `ON CONFLICT (eventId)` resolves. The duplicate would then be misclassified as `DUPLICATE_BATCH_SEQUENCE`. | data-model.md §5 (already flags the arbitration question for Phase 4) | False `INTEGRITY_ERROR` batches | On a batch-index violation, re-check whether the `eventId` now exists before classifying; include a concurrent-duplicate case in the Phase 4 test | Left for implementation; noted in data-model.md §5 |
| R-07 | M | "Even at 100× the average, the topology is far below RabbitMQ's practical limits" is unsupported while the batch size is unknown. | messaging.md §10 | Overconfident capacity claim | Remove the claim until O6 is answered | **Corrected** |
| R-08 | M | Diagrams showed Grafana scraping `/metrics`. Grafana reads from a Prometheus-compatible data source, and no such collector is documented. | architecture.md §2 (ASCII diagram) | Missing infrastructure dependency | Show a Prometheus-compatible collector; record it as an assumption | **Corrected**; assumption recorded (Q-15) |
| R-09 | M | The gap-free `receivedAt.asc` guarantee requires lag > `transaction_timeout`, but the timeout has no configuration name, value or startup check (`.env.example` has only the lag). | api.md §4; development.md §4.1; `.env.example` | The guarantee rests on an unconfigured value | Add a configuration value and a startup assertion (lag > timeout) when the application is scaffolded | Left for owner (configuration change); listed in api.md §8 and data-model.md §7 |
| R-10 | M | Inconsistent status vocabulary. The requirements "Assumptions" table mixed confirmed items with assumptions; A13 preceded A12. | docs/README.md; requirements.md; ADR status lines | Readers could not distinguish confirmed, proposed and assumed items | Adopt the owner's vocabulary with an explicit mapping from the legacy tags | **Corrected** |
| R-11 | M | Stale statements: the README status said "Phase 1.5 revision"; mvp-scope T10 predated the Phase 1.6.2 toolchain; development.md §1 said pushing was not permitted and described only `develop`/`master`, while the working branch tracks a remote. | README.md; mvp-scope.md §5; development.md §1 | Misleading project state | Update to the current, verified state | **Corrected** (the Phase 1.5 report was annotated, not rewritten) |
| R-12 | M | ADR defects: ADR-0003 cited ADR-0012 for the producer outbox; ADR-0004 had an alternative misplaced under its revision section; ADR-0009 and ADR-0010 cited the wrong Phase 1.5 finding IDs (F-38 instead of F-37, and F-37 instead of F-36); ADRs lacked rationale, security and operational implications, dependencies and open questions. | ADR-0003, ADR-0004, all ADRs | Weaker basis for approval | Restructure to one template without changing any decision | **Corrected** |
| R-13 | M | Bounding `batch.total` later (O6) would narrow the contract, which event-contract.md §7.3 classifies as a major change. | event-contract.md §7.3; schema `batch.total` | A breaking change if O6 is answered after producers adopt v1 | Resolve O6 before v1 is published to producers, or enforce the limit as a semantic rule | Left for owner; listed in the decision register |
| R-14 | M | No documented rationale for a separate service. The business case is in the brief, which is not in the repository. | README.md; requirements.md | Reviewers cannot evaluate the premise | State the architectural rationale derivable from the design, labelled as such; ask the owner to confirm the business drivers | **Corrected** (technical-team-review.md §2.2, Q-01) |
| R-15 | M | Since RabbitMQ 4.3, a message returned with `basic.nack(requeue=true)` is redelivered indefinitely without reaching the delivery limit. The design uses `nack` only for the pause path, but this was implicit. | messaging.md §6; RabbitMQ quorum-queue documentation | An implementation that `nack`s on message-level errors would loop forever | State explicitly that `nack` with requeue is reserved for the pause path | **Corrected** (direct clarification of the established procedure) |

**Not reopened:** every Phase 1.5 decision (D-01 to D-24), the toolchain
versions from Phase 1.6.2, and the ADR statuses.

## 4. Documentation changes

| File | Change |
|---|---|
| `docs/technical-team-review.md` | **New.** Single-sitting architecture review with six Mermaid diagrams, a traceability table, an ADR summary, production blockers and team questions |
| `docs/decision-register.md` | **New.** Authoritative open-decision register (O1–O8, T1–T13 with impact, component, consequence and milestone; R-items untriaged) |
| `docs/reviews/documentation-review-2026-12-06.md` | **New.** This record |
| `README.md` | Current status; "start here" pointer; index and layout updated; open questions point to the register |
| `docs/README.md` | Reading paths by role; status vocabulary with legacy-tag mapping; authority column; maintenance rules |
| `docs/requirements.md` | Vocabulary applied; §1 retitled "Baseline premises"; A12/A13 order fixed; brief caveat kept |
| `docs/architecture.md` | ASCII diagram replaced by a Mermaid container view (collector added); module table; pointers to authoritative documents |
| `docs/messaging.md` | Guarantee boundaries (R-03); topic-authorization binding note; `nack` reservation (R-15); throughput claim removed (R-07); verification date |
| `docs/security.md` | Rejection-store blast radius (R-02); rejected-payload identifier gap (R-01); residual-risk section |
| `docs/data-model.md` | Concurrency note (R-06); open questions R-05, R-09 |
| `docs/api.md` | Open question R-09; links |
| `docs/retention.md` | Durability and restore consequence (R-03); new §8 open questions (R-04, RPO/RTO) |
| `docs/event-contract.md`, `docs/mvp-scope.md`, `docs/development.md` | Status headers; vocabulary; T10 and branch facts updated; open questions moved to the register |
| `docs/adr/0001`–`0012` | Restructured to a common template; **decisions unchanged; all Proposed** |
| `docs/reviews/phase-1.5-resolution.md` | Historical-record note added at the top; body unchanged |

**Unchanged:** `docs/schemas/event.v1.schema.json`,
`docs/schemas/openapi.v1.yaml`, `.env.example`, `.gitignore`.

## 5. External verification

Checked 2026-12-06 against official vendor documentation. These are vendor
facts, not project decisions.

| Claim relied on | Result | Source |
|---|---|---|
| The quorum-queue delivery limit defaults to 20 (since 4.0) | Confirmed | [RabbitMQ — Quorum Queues](https://www.rabbitmq.com/docs/quorum-queues) |
| From 4.3, `basic.nack` with requeue does not count toward the delivery limit; `basic.reject` and connection loss do | Confirmed. The documentation also warns that such messages "can be redelivered indefinitely" | same |
| At-least-once dead-lettering needs `at-least-once` strategy, `reject-publish`, a DLX and the `stream_queue` feature flag; `drop-head` falls back to at-most-once | Confirmed | same |
| The default quorum group size is 3 | Confirmed | same |
| `user_id` is validated only if set; the `impersonator` tag allows forging; `administrator` does not | Confirmed | [RabbitMQ — Validated User-ID](https://www.rabbitmq.com/docs/validated-user-id) |
| `mandatory` returns unroutable messages to a return handler | Confirmed | [RabbitMQ — Publishers](https://www.rabbitmq.com/docs/publishers) |
| `transaction_timeout` exists in PostgreSQL 17 and bounds explicit and implicit transactions; prepared transactions are exempt | Confirmed | [PostgreSQL 17 — Client Connection Defaults](https://www.postgresql.org/docs/17/runtime-config-client.html) |

Toolchain versions (Node.js, pnpm, TypeScript, NestJS, Prisma, PostgreSQL
18.7, RabbitMQ 4.4.1) were **not** re-verified; they were set in Phase 1.6.2.

## 6. Validation

See the owner-facing summary that accompanies this review for the exact
commands and outputs. Checks performed:

- Markdown relative links and anchors across all `.md` files.
- Mermaid parsing of every diagram (`mermaid` 11 `parse()` under jsdom).
- `git diff` of both contracts is empty.
- All 12 ADR status lines read "Proposed".
- Contract-term cross-check of every field name, enum value and route used
  in prose against the contracts.
- A secret and placeholder sweep.
