# M4 Accessibility Verification Checklist (2026-12-08)

Scope: read-only audit console M4 event explorer, event detail, batch result,
sign-in, authorization/authentication states and the development-bypass shell.
This is an implementation/review artifact, not an organizational approval.

## Automated axe matrix

Playwright `e2e/accessibility.spec.ts` runs axe on the real isolated stack and
fails on any `serious` or `critical` violation. It waits for the 150 ms theme
transition to settle before scanning so final token values are measured.

| State | Light desktop | Light narrow (390 px) | Dark desktop | Dark narrow |
|---|---|---|---|---|
| Explorer first page | yes | yes | yes | yes |
| Explorer filter panel open | n/a | yes | n/a | n/a |
| Event detail (redacted entity event) | yes | yes | yes | yes |
| Batch result (COMPLETE/PARTIAL) | yes | yes | yes | yes |
| Sign-in screen | yes | yes | yes | yes |
| Bypass-labelled shell + 401 state | yes | yes | yes | yes |

Result: zero serious/critical violations for every scanned state. Light-theme
`success`/`warning` badge tokens were darkened to `#166534`/`#854d0e` during
this verification because the previous values measured 4.38:1 and 4.23:1 on
their 10 % tint backgrounds.

## Keyboard and focus checks

- Explorer: event links and First page/Next page are native links/buttons;
  Next page is disabled on the last page; the narrow-screen Filters trigger
  opens the panel, moves focus into it, closes on Escape and returns focus to
  the trigger (component and Playwright coverage).
- Event detail: the Back to events link is keyboard-focusable and Enter
  navigates; the batch link uses the same native link behavior.
- Batch lookup: inputs have associated labels; Enter in the focused submit
  button performs the lookup; inline errors are `role="alert"` and inputs set
  `aria-invalid`/`aria-describedby`.
- Shell: skip link targets `#main-content`; the primary navigation exposes
  `aria-current="page"`; read-only messaging is visible; no write controls are
  present.
- Focus visibility uses the shared `:focus-visible` ring; no custom control
  removes it.

## Manual checklist (implementation review)

- [x] Tab order follows header → navigation → main content → pagination.
- [x] Skip link becomes visible on focus and jumps to the main landmark.
- [x] Status is conveyed by text as well as color (outcomes/statuses and
      rate-limit countdown are textual).
- [x] Tables expose a caption, column headers with `scope="col"` and one
      keyboard-operable link per row.
- [x] Narrow viewports keep every table column accessible through horizontal
      scrolling and provide the filter disclosure.
- [x] Theme toggle is labelled with the action and target theme.
- [x] Loading uses `role="status"` with `aria-live="polite"`; errors use
      `role="alert"`; the active-query count is a polite status region.
- [x] Contrast verified in both themes after transition settling (axe).
- [x] Payload JSON is rendered as inert text; no `dangerouslySetInnerHTML`.
