# M2 Final Acceptance Review (2026-12-07)

- **Change:** `implement-audit-event-ingestion` (M2)
- **Branch:** `master`
- **Baseline:** `3720064360059387824b5c73992554fb837fb643`
- **Status:** **Accepted by the repository owner and ChatGPT on 2026-12-07
  for the M2 development/synthetic-data scope only.** Task 9.8 is complete.
  This is not a production-readiness statement; production blockers below
  remain open.
- **Supersedes:** `m2-implementation-review-2026-12-07.md` (historical
  pre-correction record).

## 1. Owner decisions applied

| ID | Decision | Implementation evidence |
|---|---|---|
| **C-08** | Topology split: bootstrap management verifier checks exchange/queue properties, arguments, DLX/DLQ and bindings; runtime consumer performs existence-only passive checks with no management permission | `src/broker/bootstrap.ts` verifier; `src/ingestion/consumer.ts` existence-only; integration mismatch/repair tests |
| **C-09** | Hard-budget recovery: operator raises configured budget and recreates consumer; startup recalculates usage; resume only if limits permit; still-exhausted remains paused; no runtime control API | `src/rejection/startup.ts`, `scripts/consumer.ts`, `test/integration/hard-budget.integration.spec.ts` |
| **C-10** | Rejection byte budget = cumulative original raw rejected-body bytes (`bodySize`) + separate row count; not physical storage footprint; duplicates increment neither | `budget-seed.ts`, `rejection-store.ts`, byte-budget tests, `docs/data-model.md` §3.1 |
| **Test-only fault injection** | PostgreSQL trigger for rejection-write failure; no production/runtime switch | `test/integration/rejection-fault.integration.spec.ts` |

## 2. Independent reviews

### QA

- **Model:** `opencode-go/minimax-m3.1-flash`
- **Skills loaded:** `spec-workflow`, `audit-service-backend`, `openspec`
- **Final verdict:** **READY FOR M2 ACCEPTANCE**
- **Evidence limitation:** QA shell access was permission-denied, so it
  statically inspected code/tests/config; the orchestrator executed the
  suites. QA accepted the measured evidence by attestation and independently
  verified the coverage configuration, exclusions, thresholds and absence of
  ignore directives.
- Prior HIGH-1 (topology), HIGH-2 (hard-budget recovery) and MEDIUM-1
  (rejection-write fault) are closed. MEDIUM-2 (periodic reseed) is closed by
  wiring the reseed timer. MEDIUM-3 (current coverage evidence) is closed by
  the current run below.

### Security

- **Model:** `opencode-go/deepseek-v4-pro`
- **Skills loaded:** `audit-service-backend`, `openspec`; `spec-workflow`
  permission load was rejected, content read directly from the project skill.
- **Final verdict:** **READY FOR M2 ACCEPTANCE**
- Confirmed topology verification does **not** weaken least privilege: the
  management verifier is operator/bootstrap-only; the runtime consumer remains
  `audit-consumer-dev`-only with passive existence checks and no
  declare/bind/delete/publish/management surface. No Medium/High findings.
- Low notes retained: bootstrap account has administrator tag plus broad
  vhost write/read (actual forge path refused); R-01 masking targets top-level
  `actor` only (spec scope); operator URL parser double-decodes (operator-only,
  fail-closed).

## 3. Verification evidence

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Pass |
| `pnpm typecheck` | Pass |
| `pnpm test` | **744 passed, 50 skipped** total (API 685/735; console 33; contracts 26) |
| `pnpm -C apps/api test:coverage` | **100%** all metrics, **48/48** files fully covered; 3 type-only empty files |
| `pnpm -C apps/api test:integration` | **48/48 passed** (10 files) |
| `pnpm contract` | Pass; 26 tests; pre-existing Redocly warnings only |
| `pnpm lint` | Pass |
| `pnpm -C apps/api build` | Pass |
| `pnpm -C apps/console build` | Pass |
| `openspec validate --all --strict` | **1 passed, 0 failed** |
| Migration | Applied; constraints, grants and roles verified |
| Broker | `max_message_size=1048576`; least-privilege accounts/topology; binding/property verifier; real outage/size/DLQ/identity tests pass |
| ADRs | **12/12 Proposed** |
| Tasks | **87/87 checked**; M2 owner acceptance recorded on 2026-12-07 |
| Git | **0 staged**; no commit, push, branch change, reset/rebase/amend, volume/database deletion or `other-*` interaction |

Coverage:

```text
Statements : 100% (1322/1322)
Branches   : 100% ( 778/778)
Functions  : 100% ( 300/300)
Lines      : 100% (1290/1290)
Files      : 48/48 fully covered
```

## 4. OpenSpec archive

- **Archived to:** `openspec/changes/archive/2026-12-07-implement-audit-event-ingestion/`
- **Specs synchronized:** six main capability specs created under
  `openspec/specs/`; **55 requirements** synchronized, no modified/removed/
  renamed deltas.
- **Spec validation:** 6/6 main specs pass `openspec validate --specs --strict`.
- **Archive task state:** 87 checked, 0 unchecked.
- **Active changes after archive:** none.
- **Canonical contracts:** `docs/schemas/event.v1.schema.json` and
  `docs/schemas/openapi.v1.yaml` unchanged.
- **ADRs:** 12/12 remain Proposed.

## 5. Closed corrections

- **Topology:** bootstrap verifier checks exchange/queue properties,
  arguments, DLX/DLQ, both bindings; consumer only checks existence; mismatched
  test resources fail verifier, repair restores it, test resources cleaned up;
  consumer management login returns 401.
- **Hard budget:** hard pause latches without auto-resubscribe; startup gate
  refuses still-exhausted usage; raised budget + recreated consumer drains
  backlog once; periodic reseed timer wired and cleared on shutdown.
- **Byte budget:** raw `bodySize` cumulative bytes plus row count; parseable,
  hash-only and duplicate accounting tested; duplicate increments neither.
- **Rejection-write fault:** test-only PostgreSQL trigger fails INSERT; no ack,
  backlog retained; trigger removed; one row persisted, no budget inflation.
- **Docs:** `docs/data-model.md` and `infra/README.md` state the byte-budget and
  startup/recovery semantics; `actorIdentifierHmac` marked always NULL in M2.

## 6. Residual risks and open decisions

- T1 production producer identity, T5 HMAC, R-01 final treatment, R-02 global
  blast radius, R-03 durability, R-06 handling, T6/T9 settings, O4/O6/T7/T10/
  T13 remain open or production-blocking as documented.
- R-05 masked/removed equivalence and deny-list-change false-conflict residual
  remain documented.
- Missing-principal/ID rejection collapse remains documented.
- Optional low-risk polish (not acceptance blockers): real channel-close
  redelivery test, DLQ-empty assertion during PostgreSQL outage, guard
  `pause()` when the channel is already undefined, document/remove test-only
  `operatorRecover()`, narrow bootstrap account vhost permissions.
- M2 is synthetic development data only; no production readiness claim.

## 7. Repo state

The working tree contains the M2 implementation and evidence artifacts. No
staging, commit, push, branch manipulation or destructive infrastructure action
was performed. Task 9.8 awaits owner review and acceptance.
