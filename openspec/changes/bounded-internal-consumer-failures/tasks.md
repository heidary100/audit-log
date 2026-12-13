# Tasks

> Specification work only. No task below is authorized for implementation until
> the repository owner approves this OpenSpec change.

## 1. Approval and baseline

- [ ] 1.1 Obtain explicit owner approval of this amended change, including the
  six-class classification, `basic.reject(requeue=true)`, the shared delivery
  limit of 20, delayed-retry formula (`failed`, 1000 ms, 30000 ms), regular
  policy enumeration/merge and stop rules, separate operator-only management
  authorization, existing-broker approval reference, audit record, no
  `PROCESSING_FAILED` row and the DLQ/pilot constraints; record the approval in
  the change evidence and verify the approved scope excludes L5, H1, T1, T5,
  O1, O2, R-02, R-03, a global circuit breaker and production DLQ retention
- [x] 1.2 Record the baseline branch `master`, HEAD
  `f40570a3bd46aa25b8dfb1bb415c94ee80860148`, clean working tree and the
  existing `dockerize-development-environment` change as separate scope; verify
  no unrelated change is folded into this one
- [x] 1.3 Read all regular and operator policies, the queue policy/effective
  definitions, queue arguments and message count through the management API
  without mutation; record every policy whose pattern and apply-to target the
  ingest queue, ownership/naming, priority, complete definition, the current
  selected policy and any operator override, and verify the existing queue has
  `x-delivery-limit=20` and the documented DLX/DLQ

## 2. Failure classification and consumer settlement

- [x] 2.1 Add `reject(delivery, requeue)` to the consumer channel contract and
  implement it in the amqplib adapter with `channel.reject(message, requeue)`;
  verify the adapter test asserts the exact requeue flag and that `nack` is not
  called
- [x] 2.2 Catch unexpected exceptions from `processor.process` in the consumer
  and settle them with one `reject(delivery, true)`; verify tests assert no
  ack, no cancel/pause, no `nack(requeue=true)`, continued subscription and one
  counter increment per exception
- [x] 2.3 Replace the catch-all `pause()` handling for processing errors with a
  last-resort connection-reset path; make `pause`, `nackTracked` and `ack`
  null-safe and guarded; verify tests cover absent channel/tag, rejected
  `reject`, thrown `ack`, no erroneous `nack` fallback and no thrown failure
  handler
- [x] 2.4 Preserve the dependency, rejection-store, hard-budget, rate-limit,
  permanent-rejection and enumerated-transient paths; verify the existing
  consumer tests still assert `cancel` + `nack(requeue=true)` for pauses, ack
  after committed rejection and bounded `PROCESSING_FAILED` for transient
  failures
- [x] 2.5 Verify an unexpected internal exception writes no rejection row and
  no rejection reason/schema change; add processor-level tests proving the
  transient `PROCESSING_FAILED` path is unchanged and the internal exception
  propagates to the consumer settlement
- [x] 2.6 Run the complete API unit suite and the Vitest v8 coverage gate;
  verify global and per-file statements, branches, functions and lines remain
  at 100%, with no threshold change, skip, empty test or coverage-ignore
  directive

## 3. Regular policy safety, operator authorization and delivery-limit safeguards

- [x] 3.1 Add operator-only policy-management configuration: management URL,
  dedicated credential source, managed policy name/pattern/priority,
  `apply-to=quorum_queues`, ownership allowlist, apply mode, approval reference
  and audit sink; verify runtime environment validation rejects or strips
  management credentials and configuration tests cover defaults and invalid
  values
- [x] 3.2 Implement pure regular-policy enumeration and matching: read all
  regular and operator policies, evaluate patterns conservatively, filter by
  `apply-to` quorum-queue compatibility and stop on unknown apply-to, inspect
  names, patterns, priorities, apply-to types and complete definitions, and
  enumerate every queue each pattern matches; verify tests for match/no-match,
  broad-pattern blast radius, unsupported regex, unknown apply-to, managed-name
  collision and selected-policy cross-check
- [x] 3.3 Implement every pre-mutation stop condition: multiple matching regular
  policies, equal-priority ambiguity, unapproved ownership, broader pattern
  without approval for every additional matching queue, unsupported regex,
  managed-name collision, partial or different delayed-retry keys, incompatible
  delivery-limit/DLX/overflow definitions and operator-policy precedence
  conflicts; verify no PUT, POST or DELETE is called
- [x] 3.4 Implement no-match creation and one-match merge: create the narrow
  managed policy, or preserve the single approved policy's complete definition,
  pattern, priority and apply-to while adding only the three delayed-retry
  keys; verify every existing key survives and no second matching policy is
  created
- [x] 3.5 Implement post-apply verification: exactly one regular policy matches;
  the selected `policy` and `effective_policy_definition` equal the planned
  definition; operator policies do not override delayed retry or invalidate
  `delivery-limit=20`; verify bounded visibility retry and exhaustion failure
- [x] 3.6 Implement the distinct operator entrypoint with `apply` and `verify`
  modes, with `verify` read-only; verify neither mode is imported by API or
  consumer entrypoints and verify-only cannot mutate
- [x] 3.7 Provision a dedicated least-privilege policy-management account and
  keep the credential operator-only; verify producer/consumer AMQP accounts
  cannot use policy endpoints, the dedicated account cannot manage users,
  permissions or topology beyond its policy role, and runtime environments
  contain no management credentials
- [x] 3.8 Implement `init` and `existing` apply modes: `init` may create the
  managed policy only when no regular policy matches; `existing` requires an
  explicit owner approval reference covering any additional queue matched by an
  existing policy; verify both paths and that neither overwrites unapproved
  ownership
- [x] 3.9 Implement the audit record around policy changes, including previous
  and resulting definitions, result, timestamp, approval reference and no
  credentials; verify create/merge/no-op/conflict records and that an
  audit-write failure prevents mutation
- [ ] 3.10 Wire the one-shot verification gate before the consumer and document
  the apply/verify ordering; verify a missing or mismatched policy fails the
  gate with an actionable error, the consumer does not start and the runtime
  receives no management credential
- [x] 3.11 Verify the declared `x-delivery-limit` is a positive 20 and that
  `-1`, zero, negative and non-integer values fail; verify policy application
  never deletes, purges or recreates the queue, policy, exchange, binding or
  volume
- [x] 3.12 Update `.env.example`, the operator runbook, `docs/messaging.md`,
  `docs/development.md`,
  `docs/adr/0003-rabbitmq-async-ingestion-at-least-once.md` and the relevant
  decision-register notes with the enumeration/merge rules, shared limit,
  operator-only credential/allowlist, approval reference, audit record and
  `-1` prohibition; keep ADR-0003 Proposed and do not close or reclassify
  T1, T5, O1, O2, R-02, R-03, T6 or T9

## 4. Observability, alerting and DLQ security

- [x] 4.1 Add the label-free `audit_ingest_internal_failures_total` counter,
  `recordInternalFailure()` and sanitized `internalFailure()` logger event;
  verify tests assert zero labels, one increment per failure, bounded fields,
  and absence of bodies, SQL text, secrets, tokens, stacks and unrestricted
  exception messages
- [x] 4.2 Add the Prometheus `AuditInternalConsumerFailures` alert using
  `increase(audit_ingest_internal_failures_total[5m]) > 0`; verify the rule
  file parses, the expression references the real metric and the existing
  `AuditDlqDepth` critical alert is unchanged
- [x] 4.3 Update `docs/messaging.md` §9 and `docs/security.md` §6 with the
  count-only observability contract, restricted DLQ, no automatic replay, raw
  payload residual risk, unchanged retention and the sensitive-real-data pilot
  gate; verify links and wording do not claim exactly-once or payload
  visibility
- [x] 4.4 If the Grafana development dashboard is updated, verify it shows
  counts/status only and no message body or DLQ preview; otherwise record that
  no dashboard change is required
- [x] 4.5 Run the alert/documentation checks and the full coverage gate again;
  verify no threshold change and report the coverage summary

## 5. Isolated integration and acceptance

- [x] 5.1 Add an isolated RabbitMQ 4.4.1 integration harness using an ephemeral
  container (never the persistent `audit-*` broker or PostgreSQL) with a quorum
  queue, `x-delivery-limit=2` or `3`, DLX/DLQ and `at-least-once`; verify a
  deterministic poison message records the observed delivery/attempt count and
  reaches the DLQ, and that reject, channel/connection failure and process
  termination consume the same shared limit
- [x] 5.2 Measure delayed-retry timings against
  `min(minimum_delay * delivery_count, maximum_delay)` with a documented
  tolerance; verify `basic.reject` is delayed, process/channel failure
  redelivery is delayed, `basic.nack(requeue=true)` is not delayed, repeated
  nack beyond the limit does not dead-letter, dependency pauses do not advance
  the delivery count, post-commit/pre-ack redelivery stores no duplicate
  event or rejection row, and the test does not assert the worked-example
  fourth-retry value
- [x] 5.3 Verify policy application with an existing queue and an existing
  allowlisted policy: the single match is merged with every existing key
  preserved; multiple matches, equal priority, unapproved ownership, broad
  pattern without approved blast radius, unsupported regex, name collision,
  partial/different delayed-retry keys, incompatible delivery-limit/DLX/overflow
  definitions and operator precedence conflicts stop without mutation; the
  audit record captures previous/resulting definitions; a fresh environment
  produces equivalent effective settings; a broader pattern proceeds only when
  the approval covers every additional matching queue
- [x] 5.4 Verify the startup verification gate: missing/mismatched policy fails
  with an actionable error and the consumer does not start; verify-only does
  not mutate; producer/consumer AMQP accounts cannot manage policies
- [ ] 5.5 Run the complete backend test suite, coverage gate, strict OpenSpec
  validation (`DO_NOT_TRACK=1 pnpm exec openspec validate --strict --all`) and
  the isolated integration suites; verify 100% global/per-file coverage, all
  acceptance criteria in design.md and no skipped required test
- [ ] 5.6 Request independent `qa-reviewer` and `security-reviewer` reviews of
  the implementation and evidence; verify findings are resolved or explicitly
  accepted, the 100% coverage report is attached and no milestone-completion
  claim is made before both reviews complete
- [x] 5.7 Record pilot evidence and limitations: development/synthetic data
  only, bounded by the shared broker delivery limit, delayed retry active,
  DLQ restricted and alerted, no exactly-once, no producer fault isolation, no
  production readiness and no sensitive real-data authorization

## Workflow follow-up

- Sync the accepted delta into `openspec/specs/audit-event-ingestion/spec.md`
  with `openspec-sync-specs` after implementation and review evidence exist.
- Archive this change with `openspec-archive-change` after owner acceptance,
  canonical documentation updates and the QA/security gates.
- Commit only after explicit owner approval and only as the orchestrator,
  using the current Jira ticket in the subject
  (`feat(AUDIT-REF): ...`), never rewriting history or committing unrelated
  changes.
