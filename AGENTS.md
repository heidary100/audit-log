# AGENTS.md — Permanent Engineering Rules

Rules for all OpenCode agents in this repository. This file is authoritative.
Agent files under `.opencode/agents/` add role-specific duties; they never
relax these rules.

## 1. Specification-driven development

- Follow the OpenSpec workflow documented in the `spec-workflow` skill
  (`.opencode/skills/spec-workflow/SKILL.md`), which wraps the generated
  `openspec-*` workflow skills.
- OpenSpec 2.3.0 is a project-local devDependency. Run it with
  `pnpm exec openspec ...` from the repository root (never a global install;
  set `DO_NOT_TRACK=1`). Change artifacts live under
  `openspec/changes/<id>/`; `openspec/specs/` is the behavior baseline.
  Proposals link to `docs/` and `docs/schemas/`; they never duplicate them.
- Every substantial feature or behavior change requires: proposal →
  behavior scenarios → security/privacy/failure/operations implications →
  design and contract deltas → small implementation tasks with verification
  criteria → **owner approval** → implementation → tests and independent
  reviews → archive and canonical-documentation update.
- No significant feature starts implementation before its specification is
  approved. Minor typo/format fixes are exempt. The M1 foundation was
  grandfathered as already authorized and is now accepted
  (`docs/reviews/m1-foundation-acceptance-2026-12-06.md`); M2 and later
  changes require this workflow.
- Never invent business requirements and never resolve an organizational
  question silently. Open items live in `docs/decision-register.md`
  (O1–O8, T1–T13, R-*).

## 2. Skills-first development

- Before implementation work, load the relevant project skills by exact ID:
  `spec-workflow` (project-policy wrapper) plus the relevant `openspec-*`
  workflow skill (for example `openspec-propose` or
  `openspec-apply-change`), `audit-service-backend` (backend tasks),
  `audit-service-console` (console tasks).
- Global compatibility skills under `~/.agents/skills` (e.g.
  `frontend-design`, `ui-ux-pro-max`, `ui-styling`, `ui-taste`,
  `web-design-guidelines`, `vercel-react-best-practices`) may be used after
  inspecting them. Report the exact skill IDs actually loaded for each
  significant task. Do not claim a skill was used merely because it exists.
- Never download or enable untrusted skills or plugins; inspect contents and
  provenance first.

## 3. 100% backend test coverage (non-negotiable)

- Backend tests use Vitest with `@vitest/coverage-v8`.
- Coverage inputs include all first-party backend production source files,
  including files not imported by tests. Reasonable exclusions are only:
  `*.spec.ts` / `*.test.ts` / `*.d.ts` / generated code. Anything else
  needs an explanation and owner approval.
- Global **and per-file** thresholds: statements, lines, functions and
  branches at **100%**. CI fails on any metric below 100%.
- Never lower thresholds temporarily, never auto-update a failing
  threshold, never use coverage-ignore directives to hide untested behavior,
  no empty tests, no mock-only assertions.
- Database migrations get dedicated integration validation even though SQL
  is not a TypeScript coverage target.
- Critical logic (redaction, event identity, deduplication, producer
  authentication, batch integrity) additionally warrants property-based
  tests and mutation-testing review.

## 4. Architecture, contracts and open decisions

- `docs/` is the architecture and requirements baseline. The canonical
  contracts are `docs/schemas/event.v1.schema.json` (event) and
  `docs/schemas/openapi.v1.yaml` (REST API). Reference them from code —
  never create duplicate editable copies.
- All 12 ADRs remain Proposed. Do not change ADR status or invent an
  approval.
- Do NOT implement HMAC-based identifier storage (T5 pending sign-off).
  Do NOT claim producer-level fault isolation (R-02) or a post-commit
  durability guarantee (R-03). Apply authentication-specific masking to
  rejected authentication payloads (R-01).
- Guarantee wording: at-least-once delivery; each `eventId` stored at most
  once. Never claim exactly-once.

## 5. Git safety and commit convention

- Never push, switch branches, create branches or worktrees, reset, rebase,
  amend, tag, stash or clean. History is never rewritten.
- Stage and commit only as the orchestrator, only after the repository owner
  explicitly approves the checkpoint, and only through the OpenCode `ask`
  permission prompt. Backend-builder, frontend-builder, qa-reviewer and
  security-reviewer MUST NOT stage or commit.
- Every new commit subject MUST contain a valid Jira issue key in this
  conventional form: `<type>(<JIRA-KEY>): <imperative summary>`.
  Examples: `feat(AUDIT-REF): establish audit service foundation`,
  `fix(AUDIT-REF): prevent duplicate rejection persistence`.
- Derive the ticket from the branch name when it follows the established Jira
  convention (`master` → `AUDIT-REF`). For the current
  branch, use `AUDIT-REF`. If no ticket is unambiguous, ask the owner before
  committing.
- Do not rewrite historical commits to add Jira references. Do not commit
  unrelated changes under the current ticket.
- The `.githooks/commit-msg` hook validates the subject. Activate it once with
  `git config core.hooksPath .githooks` when no other custom hooks path is in
  use.

## 6. Infrastructure isolation

- Use only the project's own Docker Compose infrastructure: PostgreSQL on
  `127.0.0.1:5433`, RabbitMQ on `127.0.0.1:5672`/`15672`, API on
  `127.0.0.1:3100`.
- The `other-*` containers (ports 5432/6379/3000/3002/5173) belong to another
  system. Never stop, reuse or modify them; never use their databases.
- Never delete volumes or databases without explicit owner approval. No
  production deployment.

## 7. Agent roles and review gates

- The orchestrator plans, delegates and integrates. Only one write-capable
  agent modifies the repository at a time. Read-only reviewers
  (`qa-reviewer`, `security-reviewer`) may run in parallel.
- No milestone is complete without independent qa and security reviews.
- Every completed backend task reports its coverage report.
- After each milestone report: completed work, responsible agent, changed
  files, commands run, tests and results, coverage, known defects,
  remaining risks, Git status and diff summary, next milestone.
