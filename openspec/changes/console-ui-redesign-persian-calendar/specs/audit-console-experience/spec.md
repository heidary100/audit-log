# Spec Delta

## ADDED Requirements

### Requirement: Self-hosted bilingual typography and locked design tokens

The console SHALL bundle self-hosted bilingual variable fonts for Persian (`fa`), English (`en`), and monospaced technical tokens as static assets compatible with a strict `font-src 'self'` Content-Security-Policy, and SHALL apply a locked light and dark color token system meeting WCAG 2.2 AA contrast targets without external font or CDN requests.

#### Scenario: Self-hosted fonts render without external network requests

- **WHEN** the console loads in Persian (`fa`) or English (`en`) in development or production
- **THEN** all UI and monospace fonts load exclusively from same-origin bundled static assets
- **AND** zero requests are made to external font CDNs

#### Scenario: Light and dark theme tokens meet WCAG 2.2 AA contrast

- **WHEN** the console is rendered in either light or dark theme at desktop or narrow viewports
- **THEN** normal text meets at least 4.5:1 contrast and interactive boundaries/icons meet at least 3:1 contrast
- **AND** visible focus indicators remain distinguishable in both themes

### Requirement: Layout-matching skeleton loading and read-only copy affordances

Data views SHALL present layout-matching skeleton placeholders during initial loading while preserving polite status announcements and request cancellation, and SHALL offer read-only clipboard copy controls for public identifiers and JSON payloads without mutating data or logging copied content.

#### Scenario: Loading state uses layout-matching skeleton

- **WHEN** an event list, event detail, or batch result request is in progress
- **THEN** the view renders structured skeleton placeholders matching the target layout within a polite status region
- **AND** exposes a cancel action where request cancellation is supported

#### Scenario: Read-only clipboard copy confirms without logging payloads

- **WHEN** an operator activates a copy control on a public event ID, batch ID, or JSON payload
- **THEN** the console attempts to copy the read-only text to the clipboard and shows an accessible confirmation state
- **AND** handles clipboard permission unavailability gracefully without logging payload values or tokens
