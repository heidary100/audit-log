# Development-only Keycloak fixture and D2 client configuration

This directory contains the single development-only realm fixture,
`audit-dev-realm.json`, and the historical host `docker exec` helper
`apply-audit-console-client.mjs`. The helper is **not** the approved
configuration path for M5.0 and must not be used as an alternate one.

The approved path is the idempotent, one-shot Keycloak Admin REST operation in
`apps/api/src/keycloak-admin/`, run through
`apps/api/scripts/keycloak-config.ts` (`pnpm -C apps/api keycloak:config`).
The fixture is the only editable definition of the desired `audit-console`
client; source code does not duplicate it.

> **Status of this task:** implementation, unit tests and documentation only.
> Nothing in this task executed against the live `audit-keycloak` container or
> any Keycloak endpoint. Running the one-shot against the development realm is
> owner-gated and remains outside task 5.3.

## Supported Keycloak version and upgrade gate

- The supported and pinned Keycloak version is **26.4.7**, image
  `quay.io/keycloak/keycloak:26.4.7@sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007`,
  matching `infra/docker-compose.yml` and the verified provenance in
  `infra/IMAGE_PROVENANCE.md`. The development realm fixture remains
  `infra/keycloak/audit-dev-realm.json`.
- The D2 operator account uses only the dedicated
  `KEYCLOAK_CONFIG_ADMIN_USERNAME` / `KEYCLOAK_CONFIG_ADMIN_PASSWORD`
  credentials and the realm-management `manage-clients` permission. It never
  falls back to the master bootstrap administrator or the broad `realm-admin`
  role.
- Keycloak **26.8.2** introduced two compatibility changes relevant to this
  path:
  - **Protocol-mapper administration:** protocol-mapper create, update and
    delete operations through the Admin REST API require realm-management
    permission by default, unless the realm explicitly delegates specific
    allowed protocol-mapper types to client administrators.
  - **Admin REST audience:** tokens must carry the built-in `kc-admin-api`
    client scope and its Admin REST API audience.
- Any upgrade to Keycloak 26.8.2 or later requires a separate compatibility
  review and explicit owner approval of any proposed permission or token-flow
  changes. Do not silently grant `manage-realm` or otherwise expand the D2
  operator privileges to make an upgrade pass.
- Official upgrade documentation:
  [Keycloak 26.8.2 upgrading guide](https://www.keycloak.org/docs/26.8.2/upgrading/).

## Preconditions and privileges

- Keycloak is healthy and the `audit-dev` realm exists (fresh volumes import
  it through `--import-realm`; an existing realm is the D2 case).
- The operator provisions a dedicated user in the **`audit-dev` realm** with
  only the realm-management `manage-clients` role.
- Supply only `KEYCLOAK_CONFIG_ADMIN_USERNAME` and
  `KEYCLOAK_CONFIG_ADMIN_PASSWORD`. Both are read from `.env.operator` at the
  repository root (or the process environment) and are never accepted from
  argv, placed in URLs, or logged.
- The master `KC_BOOTSTRAP_ADMIN_*` credentials, the master realm and the
  broad `realm-admin` role are **not** used, and there is no bootstrap or
  realm-admin fallback. Missing or empty credentials fail before any network
  request with a sanitized error.
- `KEYCLOAK_ADMIN_BASE_URL` is optional. It must be exactly
  `http://keycloak:8080` (the default, for Compose) or the host fallback
  `http://127.0.0.1:8180`. Credentials, paths, queries, fragments and
  alternate schemes/ports are rejected.

## Exact intended changes

The one-shot reads the existing `audit-console` client and requires exactly one
match (an absent or duplicate client fails closed; it never creates, deletes or
recreates one). It then makes the client match the **complete** fixture
definition, including:

- `enabled=true`, `publicClient=true`, `bearerOnly=false`,
  `standardFlowEnabled=true`, `implicitFlowEnabled=false`,
  `directAccessGrantsEnabled=false`, `serviceAccountsEnabled=false`,
  `protocol=openid-connect`
- exact redirect URIs
  `http://127.0.0.1:5174/auth/callback` and
  `http://127.0.0.1:5174/silent-check-sso.html`
- exact web origin `http://127.0.0.1:5174`
- exact post-logout redirect `http://127.0.0.1:5174/` and PKCE `S256`
- default scopes `profile`, `roles`, `basic`, `web-origins`, `acr`
- optional scopes `address`, `phone`; no `offline_access` in either set
- the `audit-service-audience` `oidc-audience-mapper` with
  `access.token.claim=true`, `id.token.claim=false`,
  `userinfo.token.claim=false` and `included.custom.audience=audit-service`

Protocol-mapper IDs are preserved by mapper name. Unrelated clients and realm
settings are not modified.

## Idempotency, verification and failures

- The current client is compared with the full desired target before any
  write. If it already matches, the one-shot skips the `PUT` and exits
  successfully, so a second run is a no-op.
- If it differs, the full pre-change client representation is recorded, the
  client is updated **in place** with `PUT` (no delete/recreate), then read
  back. Every required D2 field, the complete fixture match and preserved
  mapper IDs are verified.
- If the `PUT` or post-write verification fails, the recorded snapshot is
  `PUT` back and verified. If the rollback itself fails, the command exits
  non-zero with a sanitized message stating that manual operator intervention
  is required.
- Token-endpoint 401/403, Admin REST 401/403 (insufficient `manage-clients`
  privilege), other non-2xx responses, malformed JSON, timeouts, network
  failures, missing/duplicate clients and ambiguous mapper names are reported
  with sanitized messages and a non-zero exit code. Tokens, passwords and raw
  response bodies are never printed.

## Running it

From the repository root, with `.env.operator` populated (including the
dedicated credentials) and Keycloak healthy:

```bash
pnpm -C apps/api keycloak:config
```

Do not run this against the live development realm without owner approval.
