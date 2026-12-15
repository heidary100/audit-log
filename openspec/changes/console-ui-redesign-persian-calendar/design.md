# Design: Console UI/UX Redesign, Native Persian Localization, and Persian Calendar

## Context

See [proposal.md](proposal.md) for motivation and capability scope. The existing read-only console (`apps/console`) uses React 19, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), React Router 7, Keycloak OIDC (`keycloak-js@26.2.5`), and Vitest with `@vitest/coverage-v8` enforcing mandatory 100% global and per-file coverage (`D-M4-01`). It communicates exclusively with `GET /v1/events`, `GET /v1/events/{eventId}`, and `GET /v1/producers/{producerId}/batches/{batchId}` via same-origin proxy (`D-M4-08`), enforced by `apps/console/scripts/lint-console-guards.mjs` and `apps/console/server.mjs` (`font-src 'self'`, `script-src 'self'`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`).

All 12 ADRs remain *Proposed*, and open items `O1`–`O8`, `T1`–`T14`, and `R-*` in [decision-register.md](../../../docs/decision-register.md) remain open. Canonical contracts are [openapi.v1.yaml](../../../docs/schemas/openapi.v1.yaml) and [event.v1.schema.json](../../../docs/schemas/event.v1.schema.json).

## Goals / Non-Goals

**Goals:**
- Establish the **Forensic Compliance Ledger** visual system across all routes, primitives, and state views in both light and dark modes, meeting WCAG 2.2 AA (`D-M4-10`).
- Bundle self-hosted bilingual variable fonts (`Vazirmatn`, `Plus Jakarta Sans`, `JetBrains Mono`) and crisp vector icons (`lucide-react`) locally in `dist/assets/` under `font-src 'self'` CSP.
- Provide a pure-TypeScript Solar Hijri / Jalali calendar engine (`src/lib/jalali.ts`) and an accessible interactive `DateTimePicker` supporting Jalali (Persian default) and Gregorian (English default) plus an in-popover calendar switcher (`شمسی / میلادی`), relative time presets, and `D-M4-03` DST validation.
- Upgrade all Persian (`fa`) copy to fluent, authoritative enterprise compliance Persian while isolating LTR technical tokens (`dir="ltr"`, `unicode-bidi: isolate`).
- Maintain 100% console statement/branch/function/line coverage globally and per file (`D-M4-01`), zero E2E regressions, and full Axe WCAG 2.2 AA compliance.

**Non-Goals:**
- No backend API, PostgreSQL, RabbitMQ, Compose, Keycloak realm, or `.env*` modifications.
- No third-party CDN fonts/scripts/telemetry or new runtime dependencies that load external resources.
- No write/edit/delete/export controls or `actor.identifier` search (`D-M4-13`).
- No invented totals, page numbers, or client-side cursor fabrication (`D-M4-04`, `D-M4-06`).

## Decisions

### 1. Design Philosophy & Anti-Slop Compliance ("Forensic Compliance Ledger")

Audit consoles are forensic inspection tools where operators scan dense timestamps, trace IDs, redaction boundaries, and batch integrity anomalies under time pressure. The design intentionally rejects generic AI templates (neon cyberpunk glows, decorative mesh gradients, identical floating cards with heavy shadows, or tracked ALL-CAPS eyebrows over Persian script) in favor of crisp ledger precision:

- **One Locked Accent**: Deep Persian Cobalt (`#0F52BA` light / `#4F8FF7` dark), reserved strictly for primary actions, active navigation, focus rings, and interactive identifiers.
- **One Cool-Slate Neutral Family**: Cool slate surfaces and hairline borders that create quiet depth between canvas, surface cards, and inset code/JSON wells without muddying warm and cool greys.
- **Strict 3-Tier Shape Lock**:
  - `12px` (`rounded-xl`): primary surface cards, filter workbench, sign-in card, state panels.
  - `8px` (`rounded-lg`): form inputs, buttons, table rows/inset wells, dropdown popovers.
  - `9999px` (`rounded-full`): status pills, active filter chips, read-only badge.
- **Mechanical Anti-Slop Pre-Flight**:
  - Distinct accent hues: `1` (Deep Persian Cobalt; semantic green/amber/crimson reserved strictly for contract outcomes/redaction/errors).
  - Emoji in UI chrome: `0` (vector SVG icons from `lucide-react` only, with `aria-hidden="true"` when paired with text).
  - Decorative gradients/glows: `0`.
  - ALL-CAPS Persian headings/labels: `0` (Persian has no case; `uppercase tracking-wide` is scoped only to English/LTR via `ltr:uppercase ltr:tracking-wide` or removed in favor of clean `text-xs font-semibold`).
  - Full state cycles: layout-matching skeletons, composed empty states with next actions, inline field errors, 429 countdown, 403 distinct from 401.

### 2. Color & Surface Token System (WCAG 2.2 AA Verified)

| Token | Light Mode | Dark Mode | Role & Contrast Target |
|---|---|---|---|
| `--background` | `#F4F6F9` | `#0B0F17` | Page canvas |
| `--surface` / `--card` | `#FFFFFF` | `#111827` | Primary cards, table container, header/sidebar |
| `--surface-elevated` | `#F8FAFC` | `#182235` | Inset JSON wells, table headers, hover surfaces |
| `--foreground` | `#0F172A` | `#F1F5F9` | Primary body & headings (≥ 14:1 on card) |
| `--muted-foreground` | `#475569` | `#94A3B8` | Secondary labels, captions, hints (≥ 5.5:1 on card) |
| `--primary` | `#0F52BA` | `#4F8FF7` | Locked brand accent, primary buttons, active links |
| `--primary-foreground` | `#FFFFFF` | `#071326` | Text on primary button (≥ 7:1) |
| `--accent` | `#EBF2FE` | `#172542` | Active nav pill, subtle Cobalt tint |
| `--accent-foreground` | `#0D4399` | `#93C5FD` | Text on Cobalt tint (≥ 6:1) |
| `--border` | `#DCE3EC` | `#243044` | Hairline dividers & input borders |
| `--border-strong` | `#94A3B8` | `#475569` | High-contrast input/focus boundaries (≥ 3:1) |
| `--success` | `#15803D` | `#34D399` | `SUCCESS`, `COMPLETE` (≥ 4.5:1 text / badge contrast) |
| `--warning` | `#A16207` | `#FBBF24` | `INCOMPLETE`, `PARTIAL`, `[REDACTED]`, dev bypass |
| `--destructive` | `#B91C1C` | `#F87171` | `FAILURE`, `INTEGRITY_ERROR`, validation errors |
| `--info` | `#0369A1` | `#38BDF8` | `IN_PROGRESS` |

### 3. Self-Hosted Typography & RTL/LTR Token Architecture

- **Packages (exact-pinned in `apps/console/package.json`)**:
  - `@fontsource-variable/vazirmatn`: Persian & Arabic-script variable UI font (`Vazirmatn Variable`), bundled by Vite into `dist/assets/*.woff2`.
  - `@fontsource-variable/plus-jakarta-sans`: Latin variable UI font (`Plus Jakarta Sans Variable`) for English mode and Latin technical fragments.
  - `@fontsource-variable/jetbrains-mono`: Monospaced variable font (`JetBrains Mono Variable`) for UUIDs, RFC 3339 UTC instants, JSON keys/values, producer IDs, and JSON Pointer paths.
  - `lucide-react`: Crisp tree-shakable vector icon library (replaces ad-hoc inline SVGs while preserving bespoke `LogoMark`).
- **CSP Compatibility**: `apps/console/server.mjs` enforces `font-src 'self'` and `style-src 'self' 'unsafe-inline'`. Importing `@fontsource-variable/*` CSS directly in `src/main.tsx` causes Vite to emit local `.woff2` files under `/assets/`, requiring zero external network calls and zero `server.mjs` CSP relaxations.
- **Language-Specific Font Stack & Tabular Numerals**:
  - `:root[lang="fa"]` uses `'Vazirmatn Variable', 'Plus Jakarta Sans Variable', ui-sans-serif, system-ui, sans-serif` with `font-feature-settings: "tnum"` on numeric badges/counts/dates.
  - `:root[lang="en"]` uses `'Plus Jakarta Sans Variable', 'Vazirmatn Variable', ui-sans-serif, system-ui, sans-serif`.
  - `.font-mono` uses `'JetBrains Mono Variable', ui-monospace, SFMono-Regular, Menlo, monospace`.
- **Directional Isolation (`LtrToken`)**: Technical strings inside RTL Persian prose (UUIDs, UTC timestamps, JSON Pointers like `/actor/identifier`, `producerId`, `order` tokens) are wrapped with `dir="ltr"` and `unicode-bidi: isolate` (`[unicode-bidi:isolate]`) so slashes, colons, hyphens, and brackets never visually invert in RTL.

### 4. ASCII Layout Architecture

#### 4.1 AppShell (Desktop & Mobile) & Event Explorer
```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [Shield Logo] کنسول گزارش‌های حسابرسی   [فقط‌خواندنی]  [فا/EN] [◐] [خروج] │
├──────────────────┬─────────────────────────────────────────────────────────┤
│                  │ گزارش‌های حسابرسی                                       │
│ ● گزارش‌های      │ کاوشگر فقط‌خواندنی رویدادهای ذخیره‌شده                 │
│   حسابرسی        │                                                         │
│                  │ ┌─ فیلترهای جست‌وجو ──────────────────────────────────┐ │
│ ◫ نتیجه دسته‌ها  │ │ بازه سریع: [۱۵ دقیقه] [۱ ساعت] [۲۴ ساعت] [۷ روز]     │ │
│                  │ │ از تاریخ: [۱۴۰۵/۰۹/۲۳ ۱۴:۳۰ 📅] تا تاریخ: [...]       │ │
│                  │ │ دسته‌بندی [▾]  عملیات [▾]  نتیجه [▾]                  │ │
│                  │ │ ▸ فیلترهای پیشرفته (تولیدکننده، کنشگر، موجودیت، ...) │ │
│                  │ │ ترتیب [▾]  اندازه صفحه [25|50|100|200] [__] [اعمال]   │ │
│                  │ └─────────────────────────────────────────────────────┘ │
│                  │ فیلترهای فعال: [دسته‌بندی: ENTITY ×] · نمایش ۵۰ رویداد  │
│ ──────────────── │ ┌─────────────────────────────────────────────────────┐ │
│ حالت فقط‌خواندنی │ │ زمان رخداد (شمسی + UTC) │ دسته/عملیات │ نتیجه │ ... │ │
│ بدون تغییر داده  │ ├─────────────────────────┼─────────────┼───────┼─────┤ │
│                  │ │ ۲۳ آذر ۱۴۰۵، ۰۹:۵۰      │ ENTITY      │ [✓]   │ ID  │ │
│                  │ │ 2026-12-14T06:20:00Z    │ UPDATE      │SUCCESS│ [📋]│ │
│                  │ └─────────────────────────────────────────────────────┘ │
│                  │                              [صفحه اول]   [صفحه بعد ←]  │
└──────────────────┴─────────────────────────────────────────────────────────┘
```

#### 4.2 Interactive Jalali DateTimePicker Popover (RTL Persian Mode)
```text
┌──────────────────────────────────────────────────────────┐
│ [شمسی | میلادی]                    ‹  آذر ۱۴۰۵  ›  [امروز]│
├────┬────┬────┬────┬────┬────┬────┬───────────────────────┤
│ ش  │ ی  │ د  │ س  │ چ  │ پ  │ ج  │  ساعت (۲۴ ساعته)      │
│    │    │    │    │    │  ۱ │  ۲ │  [ ۱۴ ] : [ ۳۰ ]      │
│  ۳ │  ۴ │  ۵ │  ۶ │  ۷ │  ۸ │  ۹ │                       │
│ ۱۰ │ ۱۱ │ ۱۲ │ ۱۳ │ ۱۴ │ ۱۵ │ ۱۶ │  پیش‌نمایش UTC:       │
│ ۱۷ │ ۱۸ │ ۱۹ │ ۲۰ │ ۲۱ │ ۲۲ │[۲۳]│  2026-12-14T11:00:00Z │
│ ۲۴ │ ۲۵ │ ۲۶ │ ۲۷ │ ۲۸ │ ۲۹ │ ۳۰ │                       │
├────┴────┴────┴────┴────┴────┴────┴───────────────────────┤
│ [پاک‌کردن]                                    [تأیید]    │
└──────────────────────────────────────────────────────────┘
```

#### 4.3 Event Detail & Batch Result
- **Event Detail**: Top forensic summary strip (Event ID + Copy button, Outcome badge, Occurred/Received Jalali+UTC, Source Product/Environment) → Prominent Amber Redaction Alert Banner (when `redactionApplied === true`, showing LTR monospace chips for `redactedPaths`) → Two-column grid (`Stored Envelope` + `Classification`, `Actor` + `Entity`) → Side-by-side `Before` | `After` JSON Diff cards (or standalone `Attempted`) → Interactive `JsonViewer` cards (`Context`, `Metadata`) with syntax coloring, Expand All / Collapse All, and Read-Only Copy → `Batch` reference card.
- **Batch Result**: Inline lookup card (`Producer ID` + `Batch ID` + `Look up`) → Status Hero Card (`IN_PROGRESS` / `INCOMPLETE` / `COMPLETE` / `INTEGRITY_ERROR` badge + clear status description + `Overall Outcome` strictly when `COMPLETE`) → 5-Tile Count Strip (`Declared Total`, `Observed`, `Succeeded`, `Failed`, `Missing`) + Proportional Partition Bar (derived strictly from returned non-null integers; never invents totals) → Contract Inconsistency Alert (if any) → Integrity Issues List → Jalali + Exact UTC Timestamps Grid.

### 5. Pure-TypeScript Jalali Calendar Engine (`src/lib/jalali.ts`) & Timezone Bridge

To avoid third-party runtime date-library bloat or localization bugs, `src/lib/jalali.ts` implements deterministic arithmetic Jalali ↔ Gregorian conversion using the standard 33-year / Borna-consistent Julian Day Number (JDN) algorithm (verified across 1900–2100 against `Intl.DateTimeFormat('en-u-ca-persian')` in Vitest):

- **Functions**:
  - `isJalaliLeapYear(jy: number): boolean`
  - `daysInJalaliMonth(jy: number, jm: number): number` (months 1–6 = 31, 7–11 = 30, 12 = 29 or 30 in leap year)
  - `jalaliToGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number }`
  - `gregorianToJalali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number }`
  - `normalizeDigits(input: string): string` (maps Persian `۰–۹` and Arabic-Indic `٠–٩` to ASCII `0–9`)
  - `toPersianDigits(input: string | number): string`
  - `parseJalaliDateTime(value: string): { jy; jm; jd; hour; minute } | null` (accepts `YYYY/MM/DD HH:mm` or `YYYY-MM-DD HH:mm` with Persian or ASCII digits)
  - `formatJalaliDateTimeInput(parts: LocalDateTimeParts): string`
- **Preservation of `D-M4-03` & URL Compatibility**:
  - Canonical URL query parameters (`from`, `to`, `receivedFrom`, `receivedTo`) remain RFC 3339 UTC strings (`YYYY-MM-DDTHH:mm:ss.sssZ`).
  - `FilterDraft` continues to store canonical Gregorian wall-clock strings (`YYYY-MM-DDTHH:mm`) internally so `localDateTimeToUtc(value, timeZone)` and `buildQueryFromDraft(...)` preserve exact `D-M4-03` DST spring-forward rejection and fall-back earlier-occurrence resolution.
  - `DateTimePicker` accepts/emits `YYYY-MM-DDTHH:mm` wall-clock strings, renders and parses Jalali (`۱۴۰۵/۰۹/۲۳ ۱۴:۳۰`) in `fa` mode (or Gregorian in `en` mode), computes the live UTC preview via `localDateTimeToUtc`, and supports direct typing + keyboard grid navigation (`ArrowLeft`/`ArrowRight` mirrored in RTL, `ArrowUp`/`ArrowDown` ±7 days, `PageUp`/`PageDown` ±1 month, `Enter` to select, `Escape` to close and return focus).
- **Timestamp Formatting (`src/lib/timestamps.ts`)**:
  - Uses explicit `fa-IR-u-ca-persian` (or `Intl.DateTimeFormat('fa-IR', { calendar: 'persian', ... })`) when locale is `fa` and `en-US` (Gregorian) when locale is `en`, guaranteeing Jalali display even across browser ICU variations, while `Timestamp.tsx` always renders the exact stored UTC string in `<span dir="ltr" className="font-mono ...">`.

### 6. Native Persian (`fa.ts`) Editorial Overhaul

Key terminology standardization replacing literal machine-translated strings:

| Current Literal `fa.ts` | Redesigned Idiomatic Persian | Context |
|---|---|---|
| کنسول حسابرسی مدیریت | کنسول گزارش‌های حسابرسی | Brand / Document Title |
| پاکت ذخیره‌شده | فراداده ثبت سرور | Event envelope section |
| دسته‌بندی رویداد | رده‌بندی رویداد | Classification |
| پوشاندن / پوشانده‌شده | پنهان‌کردن / پنهان‌شده | Redaction badge & paths |
| تصاویر ساختاریافته قبل/بعد/تلاش‌شده | وضعیت داده پیش و پس از تغییر (و مقدار درخواستی) | Change section |
| مقادیر فرار داده می‌شوند و هرگز اجرا نمی‌شوند | نمایش امن JSON؛ تمام مقادیر صرفاً به‌صورت متن نمایش داده می‌شوند | Safe JSON description |
| ذخیره‌سازی داغ | مخزن جاری رویدادها | Hot storage (`404` copy) |
| پنجره کهنگی با موارد گمشده سپری شد | مهلت تکمیل دسته با وجود رویدادهای مفقود به پایان رسید | `INCOMPLETE` batch |
| نتیجه عادی با مشکلات یکپارچگی سرکوب می‌شود | به‌دلیل خطای یکپارچگی، نتیجه نهایی قابل اعلام نیست | `INTEGRITY_ERROR` batch |
| کنشگر صریحاً تهی است | فیلد کنشگر با مقدار null ثبت شده است | Explicit `null` state |
| دور زدن توسعه توکن حامل ندارد | حالت آزمایشی توسعه بدون توکن دسترسی است | Dev bypass 401 |

All canonical contract enums (`ENTITY`, `AUTHENTICATION`, `SUCCESS`, `FAILURE`, `PARTIAL`, `IN_PROGRESS`, `INCOMPLETE`, `COMPLETE`, `INTEGRITY_ERROR`, `occurredAt.desc`, `receivedAt.asc`, `[REDACTED]`, UUIDs, JSON keys) stay untranslated.

### 7. E2E Selector Compatibility, Testing & 100% Coverage (`D-M4-01`)

- **Preserved E2E & Accessibility Contracts**:
  - `LanguageSwitcher` retains a native `<select>` with accessible label `Language` / `زبان` and options `fa` / `en`.
  - `ThemeToggle` retains `aria-label` `Switch to dark theme` / `Switch to light theme` (and Persian equivalents).
  - `EventFilterForm` retains `aria-label` on the form and explicit `<label htmlFor>` associations for all 20 OpenAPI parameters (`Occurred from`, `Request ID`, `Producer`, `Category`, `Action`, `Outcome`, `Ordering`, `Page size`, etc.) so `getByLabel(...)` in both unit tests and `e2e/*.spec.ts` works seamlessly. Note: `DateTimePicker` uses a labelled text/combobox input (`id={`${formId}-${name}`}`) that accepts direct keyboard/programmatic `YYYY-MM-DDTHH:mm` or Jalali input as well as popover picking, keeping `EventFilterForm.test.tsx` and `explorer.spec.ts` compatible.
  - `ActiveFilters` retains `data-testid="event-query-status"` and chip remove buttons (`Remove {label} filter`).
  - `FilterPanel` retains `Filters` trigger, `Event filters panel` region, focus-on-open, Escape-to-close, and focus restoration.
- **Coverage (`D-M4-01`)**: Every new/modified `.ts`/`.tsx` file under `apps/console/src/` must achieve **100% statements, branches, functions, and lines** in `vitest run --coverage`, with zero threshold changes and zero coverage-ignore directives.
- **Visual Verification**: Render the running app in Playwright/browser across `fa` (RTL, Jalali) & `en` (LTR, Gregorian), Light & Dark themes, and `1280×900` + `390×844` viewports, plus run `@axe-core/playwright` scans.

### 8. Security, Privacy, and Failure Implications

- **Clipboard Safety**: `CopyButton` uses `navigator.clipboard?.writeText(...)` inside a `try/catch` with fallback status announcement; copied event IDs or JSON payloads are never logged to `console` or persisted.
- **No XSS / HTML Injection**: `JsonViewer` renders all keys and primitive values strictly as escaped React text nodes (`dangerouslySetInnerHTML` never used).
- **Same-Origin & CSP**: Self-hosted fonts and Lucide SVG icons emit zero third-party requests, keeping `apps/console/scripts/lint-console-guards.mjs` and `apps/console/server.mjs` strict CSP intact.

## Risks / Trade-offs

- **Risk**: `DateTimePicker` custom input breaking existing `fireEvent.change(getByLabelText('Occurred from'), { target: { value: '2026-03-08T01:30' } })` unit tests or browser autofill.
  → **Mitigation**: Keep the primary labelled input able to parse ISO wall-clock (`YYYY-MM-DDTHH:mm`) as well as formatted Jalali/Gregorian strings, while displaying the formatted Jalali string in `fa` mode on normal interaction and emitting canonical `YYYY-MM-DDTHH:mm` to `FilterDraft`.
- **Risk**: Jalali leap-year drift across distant years or browser ICU discrepancies.
  → **Mitigation**: Implement the exact astronomical/33-year arithmetic algorithm in `src/lib/jalali.ts` and property-test 100+ years (including 1399, 1403, 1404, 1408 leap boundaries) against `Intl.DateTimeFormat('en-u-ca-persian')`.
- **Risk**: `apps/console/package.json` dependency addition increasing bundle size or breaking `Dockerfile.production` frozen lockfile build.
  → **Mitigation**: Pin exact versions for `@fontsource-variable/vazirmatn`, `@fontsource-variable/plus-jakarta-sans`, `@fontsource-variable/jetbrains-mono`, and `lucide-react`, update `pnpm-lock.yaml` cleanly, and verify `VITE_BUILD_TARGET=production pnpm -C apps/console build` + bundle size.
- **Risk**: Unarchived `console-production-i18n` change also touches `fa.ts`/`en.ts` and UI components.
  → **Mitigation**: Do not modify `openspec/changes/console-production-i18n/`; build cleanly on top of the current `apps/console/` codebase as committed on `master` and note the relationship at archive time.

## Open Questions (For Owner Sign-Off Before Apply)

1. Confirm exact-pinned runtime dependencies in `apps/console/package.json`: `@fontsource-variable/vazirmatn`, `@fontsource-variable/plus-jakarta-sans`, `@fontsource-variable/jetbrains-mono`, and `lucide-react`.
2. Confirm English (`en`) mode calendar behavior: Gregorian by default, with an optional in-popover toggle (`شمسی / میلادی` / `Jalali / Gregorian`) for cross-referencing.
3. Confirm the redesigned Persian brand name (`کنسول گزارش‌های حسابرسی`) and visual direction ("Forensic Compliance Ledger" with Deep Persian Cobalt accent) before starting implementation.
