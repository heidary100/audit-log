# M2 Implementation Review and Acceptance Status (2026-12-07)

> **Superseded:** the final corrected acceptance record is
> [m2-final-acceptance-review-2026-12-07.md](m2-final-acceptance-review-2026-12-07.md).
> This file is retained as the historical pre-correction review record.

- **Change:** `implement-audit-event-ingestion` (M2)
- **Branch:** `master`
- **Baseline:** `3720064360059387824b5c73992554fb837fb643`
- **Status:** **Implementation substantially complete, not yet accepted.** One
  owner decision/specification delta and two evidence corrections remain.
- **Git:** no stage, commit, push, branch change or history rewrite.

## 1. Implemented slices

| Slice | Responsible agent | Model / skills | Tasks |
|---|---|---|---|
| Configuration, strict parsing, schema validation | `backend-builder` | `opencode-go/deepseek-v4.1-flash`; `spec-workflow`, `audit-service-backend`, `openspec-apply-change` | 1.1–1.8, 2.1–2.7 |
| Redaction, canonicalization, persistence, migration, rejection store | `backend-builder` | same | 3.1–3.10, 4.1–4.16, 5.1–5.7 |
| AMQP accounts/topology, producer/consumer, metrics, outage matrix | `backend-builder` | same | 1.9, 6.1–6.9, 7.1–7.17, 8.1–8.4, 9.1–9.5 |
| Final acceptance review | `qa-reviewer` | `opencode-go/minimax-m3.1-flash`; `spec-workflow`, `audit-service-backend`, `openspec` | 9.6 evidence |
| Final security review | `security-reviewer` | `opencode-go/deepseek-v4-pro`; `spec-workflow` (attempted/denied; skill file read), `audit-service-backend`, `openspec` | 9.7 evidence |

## 2. Verification evidence run by the orchestrator

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Pass |
| `pnpm typecheck` | Pass |
| `pnpm test` | **677 passed, 47 skipped** (API 677/724; console 33; contracts 26) |
| `pnpm -C apps/api test:coverage` | **100%** statements/branches/functions/lines; **47/47** files fully covered; 3 empty type-only files |
| `pnpm -C apps/api test:integration` | **45/45 passed** after two harness corrections (broker-restart resubscribe wait; delivery-limit queue `x-overflow=reject-publish`) |
| `pnpm contract` | Pass; 26 tests; pre-existing Redocly warnings only |
| `pnpm lint` | Pass |
| `pnpm -C apps/api build` | Pass |
| `pnpm -C apps/console build` | Pass |
| `openspec validate --all --strict` | Pass |
| Migration | Applied to project PostgreSQL; unique eventId, partial batch index, check, unique rejectionKey, grants verified |
| Broker | `max_message_size=1048576` effective; accounts/topology bootstrapped; real permission, identity, size, outage, DLQ and vertical-slice tests pass |
| ADRs | 12/12 remain Proposed |
| `other-*` | Never touched; project-only containers stopped/restarted for outage tests; no volume/database deletion |

Coverage values: statements **1306/1306**, branches **763/763**, functions
**296/296**, lines **1274/1274**.

## 3. Independent QA review

- **Reviewer model:** `minimax-m3.1-flash` (`opencode-go`)
- **Skills:** `spec-workflow`, `audit-service-backend`, `openspec`
- **Verdict:** **READY WITH REQUIRED CORRECTIONS**
- **Limitation:** the reviewer’s shell was permission-denied, so coverage,
  integration, typecheck, lint and contract results were inspected by source
  and configuration, not executed by that reviewer. Orchestrator ran them.

### Required corrections

| ID | Finding | Disposition |
|---|---|---|
| **HIGH-1** | The runtime consumer performs existence-only passive topology checks; the spec says it verifies durable/type/argument properties, and task 7.8 only tests a missing queue, not a mismatched one. AMQP passive declare cannot return arguments. | **OPEN — owner decision / specification delta required.** Option A: amend the delta spec/design so the consumer verifies existence and the bootstrap management verifier verifies arguments/bindings, then gate startup on that verification and add a genuinely mismatched-queue test. Option B: grant runtime management-read permission, which conflicts with C-01 and also needs owner approval. Tasks **6.3 and 7.8 remain unchecked**. |
| **HIGH-2** | Hard-budget pause now correctly does not auto-resubscribe, but there is no production operator surface or consumer-level pause→raise→resubscribe→backlog test. `operatorRecover()` is called only by tests; recovery is documented as “raise budget and restart the consumer.” | **OPEN — implement a consumer-level recovery/backlog test and state the restart mechanism, or approve a specification clarification.** Task **7.7 remains unchecked**. |
| **MEDIUM-1** | Task 7.16’s named `AUDIT_TEST_REJECTION_WRITE_FAIL` switch does not exist; the DB-outage test is not the specified rejection-write fault path. | **OPEN — implement the guarded switch/equivalent and serial test, or leave 7.16 unchecked.** Task **7.16 remains unchecked**. |
| **MEDIUM-2** | “Byte budget” was undefined: implementation charges raw rejected body bytes, not persisted row footprint. | **Documented** in `docs/data-model.md` §3.1: byte budget = raw `bodySize`, deliberately conservative. Owner may confirm this interpretation. |
| Evidence | The reviewer could not execute the 100%/integration suites. | Orchestrator executed both; exact results in §2. |

## 4. Independent security review

- **Reviewer model:** `deepseek-v4-pro` (`opencode-go`)
- **Skills:** `spec-workflow` (attempted; permission denied; content read
  directly), `audit-service-backend`, `openspec`
- **Verdict:** **READY FOR M2 ACCEPTANCE**
- **Findings:** no Medium/High. Low notes:
  - Inline development Composer fallback passwords are committed but labelled
    loopback/dev-only; not production secrets.
  - Supported schema version list has two sources, but a test detects drift.
  - Byte budget over-counts hash-only rejections (conservative, fail-safe).
- Verified: least-privilege accounts/`user_id` validation, redaction/R-01,
  strict parsing/canonicalization, rejection key/ON CONFLICT/budget,
  DB privileges, ack-after-commit, pause/reconnect, hard-budget latch, size
  limits, T1/T5/R-02/R-03 non-claims, `other-*` isolation.

## 5. Current task status

- **81/87 checked**, pending:
  - **6.3** — topology property verification (HIGH-1);
  - **7.7** — hard-budget operator recovery/test (HIGH-2);
  - **7.8** — mismatched-topology test (HIGH-1);
  - **7.16** — rejection-store fault-injection test (MEDIUM-1);
  - **9.6** — QA acceptance (corrections open);
  - **9.8** — final completion/acceptance report.
- **9.7** is complete: the independent security review is recorded in this
  file and returned READY with no Medium/High findings. It does not substitute
  for the unresolved QA corrections or owner acceptance.

## 6. Owner decisions required

1. **Topology verification:** approve Option A (consumer existence-only +
   bootstrap management argument/binding verification + mismatched-topology
   test) or Option B (runtime management read, with the C-01 implications).
2. **Hard-budget recovery:** approve the documented restart-with-raised-budget
   mechanism and a consumer-level recovery test, or add a runtime control
   surface.
3. **Rejection byte-budget meaning:** confirm “raw rejected body bytes” is the
   intended budget quantity.

## 7. Residual risks

- T1 production producer identity, T5 HMAC, R-02 blast radius, R-03
  durability, R-06 handling, T6/T9 numeric settings, O4/O6/T7/T10/T13 remain
  open.
- R-05 masked/removed-only equivalence and deny-list-change false conflicts
  remain documented residuals.
- Missing-principal/missing-message-ID rejection collapse remains documented.
- No M2 production deployment; no production readiness claim.

## 8. Git state

Nothing staged, committed, pushed, reset, rebased or branch-changed. The
working tree contains the implementation changes and test/evidence artifacts
for owner review.
