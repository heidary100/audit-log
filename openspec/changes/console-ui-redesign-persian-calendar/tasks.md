# Tasks

## 1. Owner Approval & OpenSpec Validation

- [x] 1.1 Obtain repository owner approval for `console-ui-redesign-persian-calendar` (including exact-pinned font/icon dependencies, calendar defaults, and Persian brand title) and verify `DO_NOT_TRACK=1 pnpm exec openspec validate --strict --all` passes with zero errors.

## 2. Design Tokens, Self-Hosted Typography & Core UI Primitives

- [x] 2.1 Add exact-pinned `@fontsource-variable/vazirmatn`, `@fontsource-variable/plus-jakarta-sans`, `@fontsource-variable/jetbrains-mono`, and `lucide-react` to `apps/console/package.json`, install with `pnpm install`, and verify `pnpm -C apps/console typecheck` passes.
- [x] 2.2 Configure the Forensic Compliance Ledger light/dark CSS tokens, self-hosted font stacks, `tabular-nums`, and reduced-motion rules in `apps/console/src/index.css`, `apps/console/src/main.tsx`, and `apps/console/index.html`; verify production build emits local `.woff2` font assets with zero external font URLs.
- [x] 2.3 Redesign `Button`, `Badge`, `icons.tsx`, and add `LtrToken`, `CopyButton`, and `Skeleton` primitives with unit tests in `apps/console/src/components/Primitives.test.tsx`; verify 100% per-file Vitest coverage and keyboard/ARIA states.

## 3. Pure-TypeScript Jalali Calendar Engine & Interactive DateTimePicker

- [x] 3.1 Implement `apps/console/src/lib/jalali.ts` (Solar Hijri ↔ Gregorian conversion, leap-year math, Persian/ASCII digit normalization, parsing/formatting) and write `apps/console/src/lib/jalali.test.ts` cross-checking 100+ years and leap boundaries against `Intl.DateTimeFormat('en-u-ca-persian')`; verify 100% per-file coverage.
- [x] 3.2 Update `apps/console/src/lib/timestamps.ts` and `apps/console/src/components/ui/Timestamp.tsx` to format dates with explicit `persian` calendar in `fa` mode and Gregorian in `en` mode while preserving `dir="ltr"` exact RFC 3339 UTC; update and verify `timestamps.test.ts` and `Timestamp.test.tsx` at 100% coverage.
- [x] 3.3 Build `apps/console/src/components/ui/DateTimePicker.tsx` (Saturday-first RTL Jalali & Gregorian popover grids, month/year navigation, 24h time inputs, in-popover `شمسی / میلادی` toggle, live UTC preview, RTL-aware arrow/Escape keyboard navigation, and `D-M4-03` DST validation compatibility) with `DateTimePicker.test.tsx`; verify 100% per-file coverage.

## 4. Native Persian Copywriting Overhaul & English Refinements

- [x] 4.1 Rewrite `apps/console/src/i18n/dictionaries/fa.ts` with idiomatic Persian security/audit compliance terminology, add new UI keys (`copy`, `presets`, `calendarToggle`, `expandAll`, `collapseAll`, etc.) to `en.ts` and `fa.ts` while leaving contract enums/tokens untranslated, and verify `LanguageContext.test.tsx` and all dictionary tests pass at 100% coverage.

## 5. Application Shell, Authentication Screens & Shared State Views

- [x] 5.1 Redesign `AppShell`, `Sidebar` (persistent desktop rail + accessible mobile drawer + read-only ledger badge), `Header`, `PageHeader`, `LanguageSwitcher`, and `ThemeToggle`; update `AppShell.test.tsx` and `Primitives.test.tsx` and verify 100% per-file coverage and E2E header/switcher selector compatibility.
- [x] 5.2 Redesign `SignInScreen`, `NotFoundRoute`, `LoadingState` (with layout-matching skeleton variants), `EmptyState`, `ErrorState`, `UnauthorizedState`, `AuthFailureState`, and `RateLimitedState`; update `SignInScreen.test.tsx`, `states.test.tsx`, `AuthFailureState.test.tsx`, and `RateLimitedState.test.tsx` and verify 100% per-file coverage.

## 6. Event Explorer Workbench Redesign

- [x] 6.1 Redesign `EventFilterForm` and `FilterPanel` into a two-tier filter workbench integrating `DateTimePicker` on `from`/`to`/`receivedFrom`/`receivedTo`, relative time presets (`15m`, `1h`, `24h`, `7d`, `Today`), segmented page-size presets (`25`/`50`/`100`/`200` + custom 1–200), and collapsible advanced tracing tier; update `EventFilterForm.test.tsx` and `FilterPanel.test.tsx` and verify 100% coverage.
- [x] 6.2 Redesign `ActiveFilters`, `EventTable` (localized Jalali/Gregorian + exact UTC timestamp cells, semantic outcome icons, public `eventId` `CopyButton`, zero `actor.identifier`), and `EventListRoute` (table skeleton loading, refined cursor pagination bar); update `ActiveFilters.test.tsx`, `EventTable.test.tsx`, `EventListRoute.test.tsx`, and `EventListRoute.states.test.tsx` and verify 100% coverage.

## 7. Event Detail & Batch Result Redesign

- [x] 7.1 Redesign `EventDetailView`, `EventDetailRoute`, and `JsonViewer` (forensic summary strip, prominent redaction banner with LTR JSON Pointer chips, 2-column envelope/classification/actor/entity layout, desktop side-by-side `before`/`after` comparison, syntax-colored JSON tree with expand/collapse all and read-only copy); update `EventDetailView.test.tsx`, `EventDetailRoute.test.tsx`, and `JsonViewer.test.tsx` and verify 100% coverage.
- [x] 7.2 Redesign `BatchesRoute` and `BatchResultView` (inline lookup bar, status hero, `COMPLETE`-only overall outcome callout, 5-tile tabular-numeral count strip with strictly contract-derived proportional partition bar, integrity issues, and Jalali/UTC timestamps); update `BatchesRoute.test.tsx` and `BatchResultView.test.tsx` and verify 100% coverage.

## 8. Full Verification, Visual Inspection & Independent Reviews

- [x] 8.1 Run `pnpm -C apps/console test:coverage` (assert 100% statements/branches/functions/lines globally and per file), `pnpm -C apps/console typecheck`, `pnpm -C apps/console lint` (including `lint-console-guards.mjs`), `pnpm -C apps/console test:server`, and `VITE_BUILD_TARGET=production pnpm -C apps/console build` (verify `dist/index.html` has `dir="rtl"` and local `.woff2` assets).
- [x] 8.2 Update Playwright E2E assertions if any non-contract display text changed and run browser visual + Axe WCAG 2.2 AA verification across `fa`/RTL & `en`/LTR, Light & Dark modes, and desktop (`1280×900`) & narrow (`390×844`) viewports; capture and inspect screenshots of Explorer, DateTimePicker Popover, Event Detail, Batch Result, and Sign-In.
- [x] 8.3 Obtain independent `qa-reviewer` and `security-reviewer` reviews, resolve any findings, run `DO_NOT_TRACK=1 pnpm exec openspec validate --strict --all`, and present the completed verification report to the owner.

## Workflow follow-up

- Do not stage or commit without explicit repository owner approval at the checkpoint.
- Do not sync or archive this change until the owner accepts the implemented console redesign.
