# Development-only image for the Admin Audit Logging Service web console.
#
# M5.0 builds development targets only: there is intentionally no production
# static-build stage and no gateway here. The existing operations-owned
# production build/gateway remains out of M5 scope. See
# infra/IMAGE_PROVENANCE.md for the pinned base image and digest evidence.
#
# Build from the repository root (the console is a pnpm workspace package):
#   docker build -f apps/console/Dockerfile -t audit-console-dev:<12-char-git-sha> .
#
# No real Keycloak/client values, .env files, tokens or ARG secrets are baked
# into this image. Runtime configuration is supplied by Compose or the host
# developer's mounted source/environment.
FROM public.ecr.aws/docker/library/node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20 AS dev

# Corepack must not prompt for confirmation in a non-interactive build.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# The Debian slim Node base does not ship OpenSSL or CA certificates; Corepack,
# pnpm and outbound TLS need both.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        openssl \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Activate exactly the pnpm version pinned by the workspace `packageManager`
# field (Corepack 0.36.0 ships with Node 24.21.0).
RUN corepack enable \
    && corepack prepare pnpm@12.17.0 --activate \
    && pnpm --version

WORKDIR /app

# Install workspace dependencies from the committed lockfile only. Every
# workspace package manifest must be present before the frozen install.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/console/package.json ./apps/console/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
RUN pnpm install --frozen-lockfile

# Copy the repository (console source, index.html, Vite/TypeScript configs,
# public assets and shared workspace packages). node_modules, build/test
# output, env files, .npmrc, .git and local artifacts are excluded by the root
# .dockerignore.
COPY . .

# Development default; Compose may override. Baked-in host/URL or Keycloak
# values are deliberately not set here.
ENV NODE_ENV=development

# Console development command (Vite dev server, reachable from other containers
# by binding 0.0.0.0). Compose may override.
#
# Note: avoid `dev -- --host 0.0.0.0`. With pnpm 12 the extra `--` is forwarded
# to the script, so Vite receives `-- --host 0.0.0.0`, ignores the host flag and
# stays on the 127.0.0.1 default. Passing the flag without the separator makes
# pnpm invoke `vite --host 0.0.0.0`, which binds every interface.
CMD ["pnpm", "-C", "apps/console", "dev", "--host", "0.0.0.0"]
