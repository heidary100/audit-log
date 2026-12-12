# Image Provenance — M5.0 Development Environment

Scope: development-only images for the Admin Audit Logging Service. M5.0 adds
no production image target and makes no production deployment claim. This
record captures the verified base image, external image digests, local tag
convention and the first local API image build. Digest values were obtained
from real image/manifest inspection; none are invented. Unresolved items are
called out explicitly.

Verified on: 2026-12-09 (local Docker 29.9.2, linux/amd64).

## 1. Verified Node base image

Reference used by `apps/api/Dockerfile` (and intended for the console image):

```
public.ecr.aws/docker/library/node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20
```

- Source: public Amazon ECR mirror of the official Docker Library `node`
  image (`public.ecr.aws/docker/library/node`), pulled and inspected locally.
- Node: `v24.21.0`
- Corepack: `0.36.0`
- OS: Debian GNU/Linux 12 (bookworm), slim
- Platform: `linux/amd64` (`Architecture=amd64`, `Os=linux`)
- Local image ID: `sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20`
- RepoDigest:
  `public.ecr.aws/docker/library/node@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20`
  (identical to the pinned index digest; the `@sha256:` reference is
  content-addressed and therefore immutable)
- Image created: `2026-10-06T01:45:32.370525756Z`
- Image size reported by `docker image inspect` (`.Size`, uncompressed
  bytes): `327709392`
- Package gap confirmed in the base: `openssl` and
  `/etc/ssl/certs/ca-certificates.crt` are **not** present, so the API
  Dockerfile installs `openssl` and `ca-certificates` explicitly.

Verification commands:

```bash
docker image inspect \
  public.ecr.aws/docker/library/node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20 \
  --format '{{.Id}} {{json .RepoDigests}} {{.Architecture}}/{{.Os}} {{.Created}} {{.Size}}'

docker run --rm --entrypoint sh \
  public.ecr.aws/docker/library/node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20 \
  -c 'node --version; corepack --version; openssl version || true; \
      cat /etc/os-release; uname -m'

# Build step (not host): Corepack prepares exactly the lockfile's pnpm.
corepack prepare pnpm@12.17.0 --activate && pnpm --version   # 12.17.0
```

Using an exact patch tag **plus** the index digest prevents a retag from
silently changing the toolchain; the digest is the authoritative identity.

## 2. Pinned external images (development infrastructure)

These digests were verified from the locally pulled images
(`docker image inspect` RepoDigests) and match the existing
`infra/docker-compose.yml` Keycloak reference.

| Purpose | Exact reference | Digest | Platform | Size (bytes) |
|---|---|---|---|---|
| PostgreSQL | `postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328` | `sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328` | `linux/amd64` | 666467725 |
| RabbitMQ (management) | `rabbitmq:4.4.1-management@sha256:d74949457982b2e9d353f8c983f6b490b3b19b83c75209761c338df4c886fc52` | `sha256:d74949457982b2e9d353f8c983f6b490b3b19b83c75209761c338df4c886fc52` | `linux/amd64` | 440979428 |
| Keycloak | `quay.io/keycloak/keycloak:26.4.7@sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007` | `sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007` | `linux/amd64` | 717952570 |

Evidence source: local RepoDigests plus the existing Compose manifest. For
example:

```bash
docker image inspect postgres:18.7@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328 \
  --format '{{json .RepoDigests}} {{.Architecture}}/{{.Os}}'
docker image inspect rabbitmq:4.4.1-management@sha256:d74949457982b2e9d353f8c983f6b490b3b19b83c75209761c338df4c886fc52 \
  --format '{{json .RepoDigests}} {{.Architecture}}/{{.Os}}'
docker image inspect quay.io/keycloak/keycloak:26.4.7@sha256:9409c59bdfb65dbffa20b11e6f18b8abb9281d480c7ca402f51ed3d5977e6007 \
  --format '{{json .RepoDigests}} {{.Architecture}}/{{.Os}}'
```

The existing Compose file already pins Keycloak with its digest. PostgreSQL
and RabbitMQ are still tag-only in Compose; applying these verified digests to
Compose is M5.0 task 2.6 and is not part of this image slice.

## 3. External image pinning status

- **Prometheus — resolved.** `quay.io/prometheus/prometheus:v3.5.0` was pulled
  and inspected; the exact digest is recorded in §7.
- **Grafana — resolved without Docker Hub/GHCR.** The official Grafana OSS
  13.4.0 archive was downloaded, its SHA-256 verified, and a first-party
  image was built from a verified Debian slim base; details are in §8.
- **Node, PostgreSQL, RabbitMQ and Keycloak** are recorded in §1–§2.

No external image remains unresolved for M5.1. M5.0 task 2.6 is complete when
the Compose file uses these exact tag+digest references (Compose wiring is the
next implementation phase).

## 4. Local application image convention

Locally built development images use deterministic project-owned tags derived
from the source commit; no `latest` or floating tag is used:

```
audit-api-dev:<12-char-git-sha>
audit-console-dev:<12-char-git-sha>
```

The build context is the repository root (the API is a pnpm workspace
package). Root `.dockerignore` keeps `.git`, `node_modules`, build/test
output, `.env*`, `.npmrc`, agent/OpenSpec metadata, keys, logs and local
artifacts out of the context, and excludes `apps/api/src/generated/` and the
build definition files so they are not copied into the image.

## 5. First local API image build evidence

- Source commit / branch: `ffdd73c7f9b24576e98b9998e9354d9ae269b642`
  (`master`)
- Tag: `audit-api-dev:ffdd73c7f9b2`
- Build command:

  ```bash
  docker build -f apps/api/Dockerfile -t audit-api-dev:$(git rev-parse --short=12 HEAD) .
  ```

- Build base: Node 24.21.0 bookworm-slim at the pinned digest in section 1
- Platform: `linux/amd64`; image size: `1658781707` bytes
- Image ID / manifest-list digest (`docker image inspect .Id`):
  `sha256:11df57039517f6fb56e80c5904cd1d423f264f4e7f40c47e3d08f9c4f8e0f103`
- Local RepoDigest:
  `audit-api-dev@sha256:11df57039517f6fb56e80c5904cd1d423f264f4e7f40c47e3d08f9c4f8e0f103`
  (local content digest; the image was not pushed to a registry)
- Runtime config: `NODE_ENV=development`, working directory `/app`, default
  command `pnpm -C apps/api exec nest start --watch`; Compose overrides the
  command for the consumer and one-shot init services.
- Build outcome: `pnpm install --frozen-lockfile` with pnpm `12.17.0`; Prisma
  Client `7.10.1` generated into `apps/api/src/generated/prisma`; no `.env`,
  `.npmrc`, `.git`, host `node_modules`, keys or secret files present in the
  image.
- Build-time Prisma datasource: a non-secret, build-only placeholder URL is
  scoped to the single `prisma generate` `RUN` (defined in
  `apps/api/Dockerfile`). It is not present in the image environment
  (`Config.Env` contains no datasource URL) and does not appear in first-party
  image files. Runtime datasource URLs are supplied by Compose/operator
  environment only.

The concrete tag, ID, RepoDigest and size above are the acceptance evidence
for this slice; the convention above is what later API/console builds reuse.

## 6. Local console image build evidence

- Source commit / branch: `ffdd73c7f9b24576e98b9998e9354d9ae269b642`
  (`master`)
- Tag: `audit-console-dev:ffdd73c7f9b2`
- Build command (root context):

  ```bash
  docker build -f apps/console/Dockerfile -t audit-console-dev:$(git rev-parse --short=12 HEAD) .
  ```

- Build base: the same verified Node `24.21.0-bookworm-slim` reference and
  digest as section 1 (no second base image, no floating tag). Debian slim
  lacks `openssl`/`ca-certificates`, so the Dockerfile installs both.
- Target: `dev` only. There is no production static/gateway stage and no
  production deployment claim.
- Platform: `linux/amd64`; image size: `1658431930` bytes
- Image ID / manifest-list digest (`docker image inspect .Id`):
  `sha256:ca9fc9e751d486c319e0e292de496f7f406e867cee8b75cba60d089fb3a7936b`
- Local RepoDigest:
  `audit-console-dev@sha256:ca9fc9e751d486c319e0e292de496f7f406e867cee8b75cba60d089fb3a7936b`
  (local content digest; the image was not pushed to a registry)
- Runtime config: `NODE_ENV=development`, `WORKDIR /app`, default command
  `pnpm -C apps/console dev --host 0.0.0.0`. Compose may override the command
  and supply its own environment; no host URLs, Keycloak issuer/client values
  or `.env` are baked in. `Config.Env` contains only `PATH`, `NODE_VERSION`,
  `YARN_VERSION`, `COREPACK_ENABLE_DOWNLOAD_PROMPT` and `NODE_ENV`.
- Build outcome: `pnpm install --frozen-lockfile` with pnpm `12.17.0`
  (Corepack `0.36.0`) over the pinned `pnpm-lock.yaml`; no build failure.
- Smoke evidence (`docker run --rm audit-console-dev:ffdd73c7f9b2 sh -lc ...`):

  ```text
  node=v24.21.0 pnpm=12.17.0 vite=vite/8.4.1 linux-x64 node-v24.21.0
  apps/console/src, index.html, vite.config.ts, tsconfig.json: present
  pnpm -C apps/console typecheck: exit 0
  pnpm -C apps/console test: 47 files / 494 tests passed, exit 0
  ```

- Dev-server evidence: the default CMD was started in a disposable container;
  both `http://127.0.0.1:5174/` and the container IP (`172.17.0.2:5174`)
  returned the app shell, and `/src/main.tsx` transformed to JS with HTTP 200.
- Absent from the image (verified): `.env`, `apps/console/.env`, `.npmrc`,
  `.git`, `apps/console/dist`, `apps/console/coverage`,
  `apps/console/test-results`. `node_modules` present is pnpm-install output
  (`node_modules/.modules.yaml` present), not a host copy; `.dockerignore`
  excludes host dependencies and build/test output.
- Command-form deviation: the design §3 example
  `pnpm -C apps/console dev -- --host 0.0.0.0` does **not** work with pnpm 12 —
  the extra `--` is forwarded and Vite receives `-- --host 0.0.0.0`, ignores
  the host flag and keeps the `127.0.0.1` default (observed). The image uses
  `pnpm -C apps/console dev --host 0.0.0.0`, which produces
  `vite --host 0.0.0.0` and binds all interfaces. Vite config/Compose were not
  changed in this slice.


## 7. Prometheus (official Quay distribution)

- Exact reference:
  `quay.io/prometheus/prometheus:v3.5.0@sha256:63805ebb8d2b3920190daf1cb14a60871b16fd38bed42b857a3182bc621f4996`
- Registry/source: `quay.io/prometheus/prometheus`, pulled and inspected locally on
  2026-12-09.
- Platform: `linux/amd64`.
- Image ID: `sha256:63805ebb8d2b3920190daf1cb14a60871b16fd38bed42b857a3182bc621f4996`.
- Size: `440887653` bytes.
- Created: `2025-07-14T16:46:29.345043083Z`.
- Verification:

  ```bash
  docker pull quay.io/prometheus/prometheus:v3.5.0
  docker image inspect quay.io/prometheus/prometheus:v3.5.0 \
    --format '{{.Id}} {{json .RepoDigests}} {{.Architecture}}/{{.Os}} {{.Size}} {{.Created}}'
  ```

- The digest is the immutable identity; Compose must use the `@sha256:` form,
  not the tag alone.

## 8. Grafana (first-party image from official OSS archive)

Docker Hub and GHCR were unavailable, so Grafana is built from the official
OSS release archive and a separately verified Debian slim base.

- Grafana version: `13.4.0` (Linux AMD64).
- Archive URL:
  `https://dl.grafana.com/grafana/release/13.4.0/grafana_13.4.0_47910217634_linux_amd64.tar.gz`
- Archive SHA-256:
  `536489fe267a1679697abd4b389223e0ed3a58a94837590ca4cf422ffe8c8d23`
  (downloaded and verified on 2026-12-09; the Docker build verifies it again
  and fails on mismatch).
- Base image:
  `public.ecr.aws/docker/library/debian:12-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e`
  (pulled and inspected; `linux/amd64`).
- Build command:

  ```bash
  docker build -f infra/grafana/Dockerfile \
    -t audit-grafana-dev:$(git rev-parse --short=12 HEAD) .
  ```

- Tag: `audit-grafana-dev:ffdd73c7f9b2`.
- Image ID: `sha256:a657370fcd1081a0f8dabd5d26678f29ed0a968254068de52af27f4a69e8fceb`.
- Local RepoDigest:
  `audit-grafana-dev@sha256:a657370fcd1081a0f8dabd5d26678f29ed0a968254068de52af27f4a69e8fceb`.
- Size: `4074763877` bytes (`linux/amd64`).
- Runtime user: UID/GID `472:472` (non-root).
- Provisioning baked into the image: Prometheus datasource
  (`http://prometheus:9090`), dashboard provider, and
  `Audit Development Overview` (`uid: audit-dev-overview`).
- Smoke evidence (disposable container, no host ports):
  `/api/health` returned `{"database":"ok","version":"13.4.0"}`; Grafana logs
  showed `/etc/grafana/provisioning` loaded; the admin search API found the
  `audit-dev-overview` dashboard; container ran as UID 472. The smoke
  container was removed afterward.
