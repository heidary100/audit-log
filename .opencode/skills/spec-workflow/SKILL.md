---
name: Spec-Driven Workflow (OpenSpec)
description: Project-policy wrapper around OpenSpec for this repository: owner approval gate, docs/contract source-of-truth rules, specification quality, acceptance tests, 100% backend coverage, and QA/security review gates. Use before any substantial feature or behavior change.
---

# Specification-Driven Development (OpenSpec wrapper)

This repository uses **OpenSpec 2.3.0** as a project-local devDependency for
behavior specifications. This skill is the project-policy layer; the generated
`openspec-*` skills carry the detailed workflow instructions. `AGENTS.md` is
authoritative if the two ever disagree.

## Invocation

- Use the `openspec` router skill to choose a workflow, or invoke
  `openspec-propose` directly to create a change. Implement with
  `openspec-apply-change`; revise plans with `openspec-update-change`; update
  main specs with `openspec-sync-specs`; finish with
  `openspec-archive-change`.
- Run the CLI from the repository root with `pnpm exec openspec ...` (never a
  global install). Set `DO_NOT_TRACK=1` for CLI executions.
- A change lives in `openspec/changes/<kebab-case-id>/` with `proposal.md`,
  `specs/<capability>/spec.md` (a delta), `design.md` and `tasks.md`.
  `openspec/specs/` describes current behavior; a change is a delta until it
  is archived.
- The core profile installs propose, explore, apply, update, sync, archive and
  the router. `verify` and the other optional workflows are not installed
  yet; add them later with `openspec config profile` and `openspec update`.

## Non-negotiable project policy

1. **Owner approval before implementation.** No substantial feature or
   behavior change is implemented before the owner approves its
   specification. Minor typo/format fixes are exempt.
2. **Source of truth.** `docs/` is the approved architecture and requirements
   baseline. `docs/schemas/event.v1.schema.json` and
   `docs/schemas/openapi.v1.yaml` are the canonical contracts. OpenSpec
   artifacts **link to** these; never create duplicate editable copies.
3. **Specification quality.** Include motivation, scope and non-goals,
   actors and permissions, Given/When/Then behavior scenarios, validation and
   boundary conditions, failure and recovery behavior, data-model and
   contract deltas, security/privacy implications, observability, acceptance
   criteria, test requirements and unresolved questions.
4. **Acceptance tests are mandatory.** Tests must assert behavior, including
   failure and boundary paths; empty tests, mock-only assertions and
   happy-path-only suites are not acceptable.
5. **100% backend coverage.** Statements, lines, functions and branches at
   100%, globally and per file, enforced by Vitest
   `@vitest/coverage-v8`. Never lower thresholds, never add coverage-ignore
   directives, and never exclude first-party source without owner approval.
6. **Independent reviews.** Before a milestone is complete, obtain
   `qa-reviewer` and `security-reviewer` reviews. Do not accept your own
   implementation without review.
7. **Open decisions stay open.** Cite `docs/decision-register.md` identifiers
   (`O*`, `T*`, `R-*`). Never invent business requirements or silently resolve
   an organizational question. Do not implement HMAC identifier storage (T5)
   or claim producer fault isolation (R-02) / post-commit durability (R-03).

## Workflow

Explore (optional) → Propose → **Owner review and approval** → Apply →
Verify (when the workflow is installed) → Sync/Archive.

## Boundaries

- Proposing authorizes planning only; do not edit project code during the
  propose workflow.
- Do not archive or sync a change before the owner accepts the result.
- Keep the generated `openspec-*` skills and this wrapper coherent; update
  both in the same change if the project policy changes.
