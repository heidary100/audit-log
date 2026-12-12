# Development-only image for the Admin Audit Logging Service API.
#
# M5.0 builds development targets only: there is intentionally no production
# or build stage here and no production deployment path. See
# infra/IMAGE_PROVENANCE.md for the pinned base image and digest evidence.
#
# Build from the repository root (the API is a pnpm workspace package):
#   docker build -f apps/api/Dockerfile -t audit-api-dev:<12-char-git-sha> .
#
# No secrets, .env files, operator credentials, cursor key or ARG secrets are
# baked into this image. The Prisma build-time datasource URL below is a
# non-secret, throwaway placeholder scoped to a single RUN instruction.
FROM public.ecr.aws/docker/library/node:24.21.0-bookworm-slim@sha256:d6aa754f16b3197301076f047b5def2f02ea1dbbc2ca920407d46d7ec7f87b20 AS dev

# Corepack must not prompt for confirmation in a non-interactive build.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# The Debian slim Node base does not ship OpenSSL or CA certificates; Prisma
# and outbound TLS need both.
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

# Copy the repository (source, config/, docs/schemas/, Prisma schema,
# migrations, prisma.config.ts). node_modules, generated output, env files and
# local artifacts are excluded by the root .dockerignore.
COPY . .

# Generate the Prisma client at build time. Prisma 7 requires a datasource URL
# for `generate`; the value is a non-secret build-only placeholder and is
# scoped to this RUN, so it is not persisted in the image environment.
RUN DATABASE_URL='postgresql://audit_app:build_only_placeholder@127.0.0.1:5432/audit_logs?schema=public' \
        pnpm -C apps/api prisma:generate \
    && test -f apps/api/src/generated/prisma/client.ts

# Development default; Compose may override. Baked-in host/URL operator values
# are deliberately not set here.
ENV NODE_ENV=development

# Approved API development command (NestJS watch). Compose overrides the
# command for the consumer and the one-shot init services.
CMD ["pnpm", "-C", "apps/api", "exec", "nest", "start", "--watch"]
