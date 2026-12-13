# Spec Delta

## Purpose

Defines production delivery and bilingual behavior for the read-only audit
console: a static non-Vite image, same-origin API/health access, and a
Persian-default/English-secondary RTL/LTR experience.

## ADDED Requirements

### Requirement: Persian default and English secondary

The console SHALL default to Persian (`fa`) with RTL direction in production
and staging, SHALL offer English (`en`) with LTR as the secondary language, and
SHALL persist the user's explicit language choice. Technical values SHALL NOT
be translated.

#### Scenario: Production default is Persian/RTL

- **WHEN** a production or staging build loads without a stored preference
- **THEN** the document language is `fa` and direction is `rtl`
- **AND** the primary UI copy is Persian

#### Scenario: User switches to English/LTR

- **WHEN** the user selects English in the language switcher
- **THEN** the document language becomes `en` and direction becomes `ltr`
- **AND** the choice persists across reloads

### Requirement: Accessible language switcher

The language switcher SHALL have an accessible label, keyboard operation and
visible Persian/English options in the header, sign-in card and authentication
error state.

#### Scenario: Keyboard and screen-reader use

- **WHEN** a keyboard or screen-reader user reaches the language switcher
- **THEN** its purpose and current value are announced
- **AND** both languages can be selected without a pointer

### Requirement: Production static delivery

The production image SHALL serve a prebuilt static `dist` artifact through a
Node server and SHALL NOT run a Vite development server. It SHALL serve SPA
routes with `index.html`, serve hashed assets with immutable caching, and apply
`no-store` to documents.

#### Scenario: No Vite in production

- **WHEN** the production image starts
- **THEN** the process is the static server, not Vite
- **AND** no source tree or `node_modules` is required in the runtime image

#### Scenario: SPA route and asset delivery

- **WHEN** a browser requests an app route or a hashed asset
- **THEN** the route returns the SPA document and the asset returns its correct
  content type/cache policy

### Requirement: Same-origin API and health proxy

The production server SHALL proxy only `/v1` and `/health` to the configured
`API_UPSTREAM`, SHALL preserve safe response headers, SHALL not forward cookies,
and SHALL use a bounded timeout.

#### Scenario: API request is proxied

- **WHEN** the browser requests a `/v1` or `/health` path
- **THEN** the server proxies it to `API_UPSTREAM`
- **AND** the browser never receives a cross-origin API URL or credentials

#### Scenario: Unsafe or timed-out upstream

- **WHEN** the upstream is unavailable or exceeds the proxy timeout
- **THEN** the server returns a bounded error
- **AND** no secret or upstream stack is exposed

### Requirement: Console production security headers

The production server SHALL send a CSP compatible with the configured Keycloak
origin, frame-ancestor, nosniff, referrer and no-store document headers, SHALL
reject path traversal/NUL/backslash/encoded-dot paths and unsupported methods,
and SHALL run as a non-root numeric uid.

#### Scenario: Traversal and unsafe methods are rejected

- **WHEN** a request contains traversal, a NUL/backslash/encoded dot, or an
  unsupported method
- **THEN** the server returns 400/405
- **AND** it does not read or serve outside `dist`

#### Scenario: Non-root runtime

- **WHEN** the production image runs
- **THEN** it runs as uid 10004 (gid 10000)
- **AND** it does not require a writable source tree

### Requirement: Public build configuration and no frontend secrets

Build-time `VITE_*` values SHALL be public OIDC/API configuration only. Runtime
`API_UPSTREAM`, `KEYCLOAK_ORIGIN`, `HOST` and `PORT` SHALL be supplied without
baking secrets into the image.

#### Scenario: No secret in the image

- **WHEN** the production image is inspected
- **THEN** it contains no private key, client secret, token or real environment
  file
- **AND** only public build arguments are present

### Requirement: Console acceptance tests

The console SHALL maintain unit, server and production-build tests for
language/RTL, proxy/security behavior and static delivery, and SHALL report
100% console coverage without lowering thresholds.

#### Scenario: Full console verification

- **WHEN** the console verification suite runs
- **THEN** typecheck, unit/coverage, lint, server tests and the production build
  pass
- **AND** the production image serves the SPA on a loopback smoke test

### Requirement: DevOps boundary

This change SHALL NOT modify `infra/docker-compose.yml` or real environment
files. The console image/build/runtime contract SHALL be documented for a
separate DevOps change.

#### Scenario: Compose remains DevOps-owned

- **WHEN** the console implementation diff is inspected
- **THEN** `infra/docker-compose.yml` and real environment files are unchanged
- **AND** the handoff documents image, build args, runtime env, port and uid
