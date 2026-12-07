---
name: Audit Console Conventions
description: The read-only React audit console's constraints: REST-API-only data access, Keycloak OIDC login, UI states, themes, accessibility. Load for any console task.
---

# Audit Console Conventions

Load this skill before console work, together with `spec-workflow` for any
substantial change. `AGENTS.md` is authoritative for permanent rules.

## Constraints

- The console communicates **exclusively** with the REST API described by
  `docs/schemas/openapi.v1.yaml` (see `docs/api.md`). It must never connect
  to PostgreSQL or RabbitMQ directly.
- Read-only: no editing or deletion of audit events anywhere in the UI.
- Authentication: Keycloak OIDC bearer tokens; handle 401 (login) and 403
  (authorization-denied) distinctly. Use the backend's development-only
  realm and placeholder role names; never hardcode real realms, clients or
  credentials.
- Stack: React + Vite + TypeScript (strict), Tailwind for styling, a
  consistent component system (shadcn/ui-style architecture or equivalent),
  Vitest for tests. ESM and NodeNext-compatible TypeScript like the backend.
  Pin exact versions.

## Required UI behavior

- Event explorer: server-side pagination via the opaque `cursor` (bound to
  its ordering and filters); filters for date range, product, environment,
  actor, action, category and outcome.
- Event detail: stored-event envelope; before/after change presentation;
  redaction indicators (`redactedPaths`, `redactionApplied`); show
  `"[REDACTED]"` values as such.
- Batch view: status `IN_PROGRESS` / `INCOMPLETE` / `COMPLETE` /
  `INTEGRITY_ERROR` and `overallOutcome` only when `COMPLETE`.
- States: loading, empty, error, authorization-denied — all present and
  tested.
- Responsive layout; professional compact enterprise design; dark and light
  themes; accessibility (labels, focus management, contrast, keyboard
  navigation).

## Skills to combine

For design work also load the relevant global compatibility skills after
inspecting them: `frontend-design`, `ui-ux-pro-max`, `ui-styling`,
`ui-taste`, `web-design-guidelines`, `vercel-react-best-practices`.
Report the exact IDs loaded.

## Safety

- Never commit, push or change branches (owner commits).
- Synthetic data only; never invent product names, realms or role mappings.
