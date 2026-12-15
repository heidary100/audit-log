# Proposal: Console UI/UX Redesign, Native Persian Localization, and Persian Calendar

## Why

The current read-only audit console (`apps/console`) was built with minimal utilitarian UI primitives—using raw browser system fonts, monotonous stacked cards, unformatted ISO timestamps in `EventTable`, a sprawling filter form with native Gregorian `<input type="datetime-local">` controls, and literal machine-translated Persian (`fa`) strings (such as `پاکت ذخیره‌شده`, `مقادیر فرار داده می‌شوند`, `تصاویر ساختاریافته`, `پنجره کهنگی`, `سرکوب می‌شود`, `پوشاندن`, and `ذخیره‌سازی داغ`). Operators need a cohesive, authoritative enterprise forensic workbench with fluent, idiomatic Persian UX copy, full Persian (Solar Hijri / Jalali) calendar date display and interactive `DateTimePicker` controls, and refined responsive light and dark themes that preserve all existing security, privacy, and API contracts.

## What Changes

- **Forensic Compliance Ledger design system**: Introduce a locked visual token system in `apps/console` pairing a cool-slate neutral hierarchy with a single Deep Persian Cobalt accent (`#0F52BA` light / `#4F8FF7` dark), a strict 3-tier corner-radius scale (`12px` / `8px` / `full`), WCAG 2.2 AA contrast parity across light and dark modes, self-hosted bundled typography (`@fontsource-variable/vazirmatn` for Persian, `@fontsource-variable/plus-jakarta-sans` for English, `@fontsource-variable/jetbrains-mono` for technical tokens under `font-src 'self'` CSP), and crisp vector iconography (`lucide-react`, exact-pinned).
- **Persian (Solar Hijri / Jalali) calendar engine and interactive `DateTimePicker`**: Add a pure-TypeScript, zero-external-date-library Jalali calendar engine (`src/lib/jalali.ts`) and an accessible interactive `DateTimePicker` (`src/components/ui/DateTimePicker.tsx`) supporting Jalali (Saturday-first RTL, Persian months and numerals, 24-hour time) in `fa` mode and Gregorian in `en` mode, with an optional in-popover calendar toggle (`شمسی / میلادی`) for cross-referencing, relative time presets (`15m`, `1h`, `24h`, `7d`, `Today`), live RFC 3339 UTC preview, and full preservation of `D-M4-03` DST gap rejection and fall-back earlier-occurrence UTC resolution.
- **Explicit Persian calendar timestamp display**: Update `src/lib/timestamps.ts` and `Timestamp.tsx` and apply localized formatting across `EventTable`, `ActiveFilters`, `EventDetailView`, and `BatchResultView` using explicit `calendar: 'persian'` in `fa` mode and Gregorian in `en` mode, while always preserving the exact stored RFC 3339 UTC instant for operator verification.
- **Native Persian (`fa`) UX copywriting overhaul**: Rewrite `apps/console/src/i18n/dictionaries/fa.ts` (and refine paired English labels in `en.ts`) into fluent, domain-accurate Persian security and audit compliance terminology while leaving canonical contract enums, UUIDs, `[REDACTED]`, JSON keys, ordering tokens, and RFC 3339 UTC values untranslated and isolated with `dir="ltr"` in RTL views.
- **Complete view-layer redesign (strictly read-only and contract-faithful)**:
  - **Shell & auth surfaces (`AppShell`, `Sidebar`, `Header`, `PageHeader`, `LanguageSwitcher`, `ThemeToggle`, `SignInScreen`, `NotFoundRoute`, `states/*`)**: Refined persistent sidebar with a read-only ledger indicator and responsive mobile navigation drawer, LTR-isolated technical/user badges, layout-matching skeleton loading states, and composed empty/error/rate-limit/403 states.
  - **Event Explorer (`EventListRoute`, `EventFilterForm`, `ActiveFilters`, `EventTable`, `FilterPanel`, `RateLimitedState`)**: Ergonomic two-tier filter workbench (always-visible time/classification/search tier with relative time presets + collapsible advanced tracing tier), segmented page-size presets (`25`/`50`/`100`/`200` + custom 1–200), localized active filter chips, stacked Jalali + exact UTC timestamp cells, semantic outcome badges with icons, and one-click read-only copy for public `eventId`.
  - **Event Detail & JSON Inspector (`EventDetailRoute`, `EventDetailView`, `JsonViewer`)**: Forensic summary header, prominent redaction banner with LTR JSON Pointer chips, two-column envelope/classification and actor/entity cards, compact absent/null treatments, desktop side-by-side `before`/`after` change comparison, and syntax-differentiated interactive `JsonViewer` with expand/collapse all and read-only copy.
  - **Batch Result (`BatchesRoute`, `BatchResultView`)**: Refined inline lookup bar, status hero + overall-outcome callout strictly for `COMPLETE` batches, five-tile tabular-numeral count strip with proportional partition bar derived solely from returned counts, styled integrity issues, and Jalali/UTC timestamps.

### Non-Goals and Boundaries

- No changes to `apps/api`, PostgreSQL, RabbitMQ, [openapi.v1.yaml](../../../docs/schemas/openapi.v1.yaml), [event.v1.schema.json](../../../docs/schemas/event.v1.schema.json), `infra/docker-compose.yml`, Keycloak realms, or `.env*` files.
- No create, edit, delete, export, or identifier-search controls anywhere in the console; read-only boundaries and `D-M4-13` PII minimization remain strictly enforced.
- No third-party CDN fonts, external scripts, or telemetry; strict `font-src 'self'` CSP in `apps/console/server.mjs` remains unchanged.
- No modification to ADR statuses (all 12 ADRs remain *Proposed*), open items in [decision-register.md](../../../docs/decision-register.md) (`O1`–`O8`, `T1`–`T14`, `R-*`), or the separate unarchived `console-production-i18n` change (`audit-console-production`).

## Capabilities

### New Capabilities

- `audit-console-persian-calendar-i18n`: Deterministic pure-TypeScript Persian (Solar Hijri / Jalali) calendar conversion engine, accessible interactive Jalali/Gregorian `DateTimePicker` with relative time presets and live UTC preview, explicit Persian calendar timestamp formatting alongside exact RFC 3339 UTC, and native Persian security/compliance UX copywriting standards.

### Modified Capabilities

- `audit-console-experience`: Adds self-hosted bundled bilingual typography (`Vazirmatn`, `Plus Jakarta Sans`, `JetBrains Mono`) compatible with `font-src 'self'` CSP, locked light/dark design tokens, layout-matching skeleton loading states, and accessible read-only clipboard copy affordances.
- `audit-console-event-explorer`: Adds localized Jalali/Gregorian timestamps in `EventTable` and `ActiveFilters`, a two-tier filter workbench with quick relative time presets and segmented page-size presets, and read-only `eventId` copy while keeping all 20 OpenAPI query parameters and history-state cursor pagination intact.
- `audit-console-event-detail`: Adds a forensic summary header, prominent redaction banner, desktop side-by-side `before`/`after` change comparison, and syntax-differentiated interactive JSON inspector with expand/collapse all and read-only copy.
- `audit-console-batch-result`: Adds a five-tile tabular-numeral count summary with a proportional partition bar derived solely from returned counts and localized Jalali/Gregorian + UTC timestamps.

## Impact

- **Affected code**: `apps/console/package.json`, `pnpm-lock.yaml`, `apps/console/index.html`, `apps/console/src/index.css`, `apps/console/src/lib/jalali.ts` (new), `apps/console/src/lib/timestamps.ts`, `apps/console/src/lib/date-time.ts`, `apps/console/src/i18n/dictionaries/{fa,en}.ts`, `apps/console/src/components/**`, `apps/console/src/features/**`, `apps/console/src/routes/**`, and corresponding console unit and Playwright E2E/Axe tests.
- **Canonical contracts & docs referenced**: [openapi.v1.yaml](../../../docs/schemas/openapi.v1.yaml), [event.v1.schema.json](../../../docs/schemas/event.v1.schema.json), [decision-register.md](../../../docs/decision-register.md) (`D-M4-01`–`D-M4-21`).
- **Owner decisions required before implementation**:
  1. Approval of exact-pinned console dependencies for self-hosted fonts (`@fontsource-variable/vazirmatn`, `@fontsource-variable/plus-jakarta-sans`, `@fontsource-variable/jetbrains-mono`) and vector icons (`lucide-react`).
  2. Approval of calendar default behavior: Persian (`fa`) defaults to Solar Hijri / Jalali and English (`en`) defaults to Gregorian, with an optional in-popover calendar toggle (`شمسی / میلادی`) for cross-referencing.
  3. Approval of the "Forensic Compliance Ledger" visual design direction, Persian brand title (`کنسول گزارش‌های حسابرسی`), and scope to proceed to `openspec-apply-change`.
