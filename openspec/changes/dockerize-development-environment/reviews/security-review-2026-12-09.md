# M5.0 Independent Security Review — 2026-12-09

> Recorded by the orchestrator from the reviewer's returned report. The reviewer was read-only and did not modify repository files. Shell access was denied in the reviewer sandbox; orchestrator validation evidence is in `validation-evidence-2026-12-09.md`.

## 1. Model and skills

- **Provider / model ID:** `opencode-go/deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1017).
- **Skill IDs loaded:** `audit-service-backend` only.

## 2. Scope and limitations

Read-only confirmation. The reviewer did **not** modify files, run shell/Docker/Compose/Git writes, or execute `openspec validate`, builds, or tests. The reviewer inspected the corrected artifacts and baseline references. The current `reviews/validation-evidence-2026-12-09.md:34-36` still recorded `scenarios=58` at review time; the refreshed evidence file records the current 63-scenario artifacts.

## 3. Prior major finding: D-M4-17 supersession

**Closed.** Verified from the corrected artifacts:

- `proposal.md:99-101` requires superseding D-M4-17 **in full**, including the operator `kcadm` path and fresh-container/realm alternative, and removing the host `kcadm` path.
- `proposal.md:141-143` now excludes the D-M4-17 client-configuration mechanism from "Not changed".
- `proposal.md:151-156` records full D-M4-17 supersession in the D1 decision text.
- `design.md:85-86`, `:654-657`, `:678-680` state D-M4-17 is superseded in full, require the decision register to mark it superseded, and require task 9.5 to remove the host `kcadm` path from `docs/security.md`.
- `tasks.md:76` (task 9.5) requires full supersession of both alternatives and removal of the host `kcadm` path.

The baseline `docs/decision-register.md:194` and `docs/security.md:297-301` still contain the old D-M4-17/`kcadm` text, which is expected before implementation; task 9.5 is now the explicit closure action.

The related D2/credential and fixture-state corrections are also verified:

- `design.md:467-474` requires dedicated `KEYCLOAK_CONFIG_ADMIN_USERNAME`/`PASSWORD` in `audit-dev` with narrow `manage-clients`, and prohibits master/bootstrap/`realm-admin`.
- `design.md:475-490`, `spec.md:263-271`, and `tasks.md:42` enumerate the complete client state, including `enabled`, `bearerOnly`, `implicitFlowEnabled`, `serviceAccountsEnabled`, protocol, scopes, no `offline_access`, redirects, web origin, PKCE, post-logout and mapper-ID preservation.
- `design.md:585-589` includes the dedicated D2 narrow administrator in `.env.operator`.

## 4. Remaining findings

- **Minor / administrative:** `reviews/validation-evidence-2026-12-09.md:34-36` still reports `scenarios=58`; the corrected spec and traceability matrix contain 63. The orchestrator will refresh it and record strict validation against the current 63-scenario artifacts before acceptance. This is not a blocking or major specification finding.
- **Implementation condition (not a spec finding):** task 9.5 must actually remove the D-M4-17 `kcadm` text from `docs/decision-register.md` and `docs/security.md`; the current baseline still shows it, as expected pre-implementation.

No blocking or major findings remain.

## 5. Verdict

`READY FOR M5.0 OWNER ACCEPTANCE`
