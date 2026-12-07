# M2 critical-logic mutation review (2026-12-07)

Scope: the security-critical M2 predicates in `apps/api/src`. This is a
targeted manual mutation review; no automated mutation runner is installed in
the repository, so no tool-generated surviving-mutant report is claimed. Each
predicate was reviewed against the tests that fail when the predicate is
inverted, removed or weakened.

| Predicate | Mutation considered | Evidence that kills it |
|---|---|---|
| Deny-list normalization (`_`, `-`, `.` removal, case folding) | Remove separator removal or case folding | `redaction/deny-list.spec.ts` variants `PassWord`, `pass-word`, `pass_word`, `pass.word`; `redaction.property.spec.ts` |
| Long-term substring / short-term exact match | Change substring to exact or short to substring | `deny-list.spec.ts` long terms, `pwdcode`/`pinned` false cases |
| RFC 6901 path construction | Drop escaping or base prefix | `redact.spec.ts` `token/a~b`, `~secret`; `redaction.property.spec.ts` pointer resolution |
| Recursive masking / whole-object masking | Recurse into a matched value or skip nested arrays | `redact.spec.ts` whole-object and nested-array cases |
| Unresolved identifier removal | Leave `identifier` in place | `redact.spec.ts`, `accepted-event.spec.ts`, `redaction.property.spec.ts` |
| R-01 rejected-payload masking | Mask only when type is present, or skip AUTHENTICATION | `redact.spec.ts` missing/invalid type and `rejection.integration.spec.ts` R-01 case |
| Strict-parser duplicate detection | Use last-value-wins / remove `seen` check | `strict-json.spec.ts` duplicate root/nested/escaped keys; `validation.property.spec.ts` |
| Lone-surrogate rejection | Drop `isWellFormed` | `strict-json.spec.ts`, `validation.property.spec.ts` |
| Non-finite rejection | Drop `Number.isFinite` | `strict-json.spec.ts` `1e400`, `-1e400`; property |
| Depth scanner root/depth count | Count root as 0 or ignore string state | `limits.spec.ts` 32/33, braces-in-strings, escaped quotes |
| Fatal UTF-8 | Use lossy decode | `limits.spec.ts` invalid sequence; `limits.spec.ts` size-before-decode |
| Canonical UUID enforcement | Accept uppercase/URN | `contract.spec.ts`, `semantics.spec.ts`; integration rejects non-canonical |
| Timestamp truncation / offset normalization | Round instead of truncate, drop offset | `timestamp.spec.ts` `.123456789`, `.1`/`.100000`, rollover, leap day |
| Content-hash input | Hash pre-redaction content or include envelope | `accepted-event.spec.ts`, `canonicalize.spec.ts`, `rejection-key.property.spec.ts` |
| Rejection-key domain/tags/length prefixes | Concatenate unlabelled or omit domain/tag | `rejection-repository.spec.ts` byte vectors; `rejection-key.property.spec.ts` |
| Reason not in rejection key | Add reason to the key | Integration classification-change test leaves one row |
| Duplicate/conflict classification | Treat different hash/producer as duplicate | `event-repository.spec.ts`; `persistence.integration.spec.ts` |
| R-06 batch re-check | Blindly return `DUPLICATE_BATCH_SEQUENCE` | `event-repository.spec.ts` found-event rows; concurrent integration test |
| SQLSTATE mapping | Treat unknown as transient or retry `42501` | `database-errors.spec.ts`; `event-repository.spec.ts` |
| Rejection duplicate confirmation | Ack conflict without read-back | `rejection-repository.spec.ts`; `rejection.integration.spec.ts` |
| Budget new-row-only increment | Increment on duplicate/rate pause | `rejection-store.spec.ts`; `rejection.integration.spec.ts` |
| Budget hard pause | Auto-clear on reseed/refill | `budget-service.spec.ts` hard-pause latch; integration operator-recovery test |

## Documented equivalent/defensive survivors

- `Math.max(0, elapsed)` in the token-bucket refill is equivalent for the
  monotonic `Clock` contract; the backwards-clock test still pins the intended
  fail-safe behaviour.
- The `Number.isInteger` checks on batch fields are defence in depth after
  Ajv; removing them is still killed by the direct semantic unit tests.
- The defensive `Unsupported JSON value` AST branch cannot be produced through
  Momoa JSON mode; it is covered by an explicit fabricated-node test so the
  fail-closed branch is not untested.

No unexamined surviving mutant was found in the reviewed predicates.
