# Console Production Image and Server Contract

**Status:** Additive implementation contract for the DevOps handoff. The
image is build-verified locally; nothing here authorizes a production or
staging deployment. Production deployment wiring lives in
[docker-compose.production.yml](../docker-compose.production.yml).

## Image

- File: `apps/console/Dockerfile.production` (the development
  `apps/console/Dockerfile` stays unchanged).
- Build from the repository root:
  ```bash
  docker build -f apps/console/Dockerfile.production \
    --build-arg VITE_KEYCLOAK_URL=https://<operator-keycloak-origin> \
    --build-arg VITE_KEYCLOAK_REALM=<operator-realm> \
    --build-arg VITE_KEYCLOAK_CLIENT_ID=<operator-console-client> \
    --build-arg VITE_API_BASE_URL= \
    --build-arg VITE_AUTH_DISABLED=false \
    -t audit-console-prod .
  ```
- Base: `node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20`
  (same pinned digest as the API production image).
- The runtime stage contains only `/app/dist`, `/app/server.mjs` and the Node
  runtime. It does not contain the pnpm workspace, `node_modules`, Vite or a
  development server.

## Public build arguments

Baked into the browser bundle; never pass secrets.

| Argument | Required | Notes |
| --- | --- | --- |
| `VITE_KEYCLOAK_URL` | yes | Public HTTPS Keycloak origin. No loopback, placeholder or non-HTTPS value. |
| `VITE_KEYCLOAK_REALM` | yes | Operator realm. Must not be the development realm `audit-dev`. |
| `VITE_KEYCLOAK_CLIENT_ID` | yes | Public browser client. Must not be the development client `audit-console`. |
| `VITE_API_BASE_URL` | yes | Must be empty: the console calls same-origin `/v1` and `/health`. |
| `VITE_AUTH_DISABLED` | no | Must not be `true`; the production guard rejects the bypass. |
| `VITE_BUILD_TARGET` | set by image | `production`; the build fails closed without it. |

The image enforces the empty API base and non-`true` bypass at build time, and
the runtime configuration guard rejects development/placeholder Keycloak
values.

## Runtime environment

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `8080` | Container listen port (validated 1–65535). |
| `HOST` | `0.0.0.0` | Container-internal bind; publishing is a DevOps decision. |
| `API_UPSTREAM` | `http://api:3100` | Absolute HTTP(S) origin only; no path, query, fragment or credentials. |
| `KEYCLOAK_ORIGIN` | unset | Optional public Keycloak origin added to the CSP `connect-src`/`frame-src`/`form-action`. Set it when browser token requests must reach Keycloak directly; without it the CSP allows only `'self'`. |
| `NODE_ENV` | `production` | Set by the image. |

No Keycloak client secret, API token, database or broker credential belongs in
this container. Request logs are not emitted; response bodies, tokens, cookies
and query strings are never logged.

## Process and security

- `CMD ["node", "server.mjs"]`, non-root `USER 10004:10000`, port `8080`.
- `server.mjs` is dependency-free: a static/SPA server plus a same-origin proxy.
  It never starts Vite.
- `GET`/`HEAD` only; other methods return `405` with `Allow: GET, HEAD`.
- Static files come from `dist`. Extensionless application routes (`/`,
  `/events`, `/events/{eventId}`, `/batches`, `/batches/{producerId}/{batchId}`,
  `/auth/callback`) fall back to `index.html`; a missing file-like path is
  `404`.
- Encoded dot-segment/traversal paths, NUL bytes and backslashes are rejected
  with `400`; other encoded characters are decoded only to resolve a file
  constrained to `dist`.
- Proxy targets are limited to `/v1` and `/health`; responses are `no-store`.
  Only origin-form request targets are proxied: the server rejects network-path
  (`//host/...`), absolute-form (`http://host/...`), asterisk and
  control-character targets with `400` before routing, and the proxy rebuilds
  the target from the parsed path and query against the fixed `API_UPSTREAM`
  origin. A caller can never choose, override or redirect the upstream host;
  the `Host` header is always the configured upstream host.
  Browser cookies are not forwarded; upstream `Set-Cookie`, `Server` and
  `X-Powered-By` are stripped. `WWW-Authenticate`, `Retry-After`,
  `Content-Type` and request IDs are preserved.
- The proxy timeout is 15 seconds; an upstream failure returns a generic
  `502 Bad Gateway` without upstream details.

## Headers and caching

Document responses carry `Content-Security-Policy` (no inline scripts or eval,
`frame-ancestors 'none'`, configured Keycloak origin), `X-Frame-Options: DENY`,
`Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`,
`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy:
same-origin`, `Permissions-Policy` and `Cache-Control: no-store`.
`/silent-check-sso.html` and `/silent-check-sso.js` are the only frameable
responses (`SAMEORIGIN` / `frame-ancestors 'self'`) and stay `no-store`.
`Strict-Transport-Security` (`max-age=31536000; includeSubDomains`) is sent only
for a TLS-terminated request (`socket.encrypted` or
`X-Forwarded-Proto: https`).

Hashed `/assets/*` files are `public, max-age=31536000, immutable`; other
static files are `no-cache`; documents, SPA fallbacks and proxied API/health
responses are `no-store`.

## Operational notes

- The server handles `SIGTERM`/`SIGINT` gracefully with a 10-second forced
  close fallback.
- Compose service wiring, TLS termination, DNS, network policy, secret mounting
  and deployment remain DevOps-owned and require separate approval.
- Health probes can target the same-origin `/health/live` and `/health/ready`
  paths, which the server proxies to `API_UPSTREAM` unchanged.
