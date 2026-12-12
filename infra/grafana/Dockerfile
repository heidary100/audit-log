# First-party development-only Grafana image.
#
# Docker Hub/GHCR are unavailable in this environment, so this image builds
# Grafana OSS from the official release archive and a separately verified
# Debian slim base. The archive checksum is verified during the build; a
# mismatch fails the build. No production deployment claim is made.

FROM public.ecr.aws/docker/library/debian:12-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

ARG GRAFANA_VERSION=13.4.0
ARG GRAFANA_ARCHIVE_URL=https://dl.grafana.com/grafana/release/13.4.0/grafana_13.4.0_47910217634_linux_amd64.tar.gz
ARG GRAFANA_SHA256=536489fe267a1679697abd4b389223e0ed3a58a94837590ca4cf422ffe8c8d23

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        fontconfig \
        libfreetype6 \
        tzdata \
    && rm -rf /var/lib/apt/lists/*

RUN set -eux; \
    curl -fL --retry 3 --retry-delay 2 -o /tmp/grafana.tar.gz "$GRAFANA_ARCHIVE_URL"; \
    echo "$GRAFANA_SHA256  /tmp/grafana.tar.gz" | sha256sum -c -; \
    mkdir -p /usr/share/grafana; \
    tar -xzf /tmp/grafana.tar.gz -C /usr/share/grafana --strip-components=1; \
    rm -f /tmp/grafana.tar.gz; \
    /usr/share/grafana/bin/grafana --version | grep -F "grafana version ${GRAFANA_VERSION}"

RUN groupadd --system --gid 472 grafana \
    && useradd --system --uid 472 --gid 472 --home-dir /usr/share/grafana --shell /usr/sbin/nologin grafana \
    && mkdir -p /var/lib/grafana /var/log/grafana /etc/grafana/provisioning \
    && chown -R 472:472 /usr/share/grafana /var/lib/grafana /var/log/grafana /etc/grafana/provisioning

COPY infra/grafana/provisioning/ /etc/grafana/provisioning/
COPY infra/grafana/dashboards/ /var/lib/grafana/dashboards/
RUN chown -R 472:472 /etc/grafana/provisioning /var/lib/grafana/dashboards

ENV GF_PATHS_HOME=/usr/share/grafana \
    GF_PATHS_DATA=/var/lib/grafana \
    GF_PATHS_LOGS=/var/log/grafana \
    GF_PATHS_PLUGINS=/var/lib/grafana/plugins \
    GF_PATHS_PROVISIONING=/etc/grafana/provisioning \
    GF_SERVER_HTTP_ADDR=0.0.0.0 \
    GF_SERVER_HTTP_PORT=3000 \
    GF_SECURITY_ADMIN_USER=admin \
    GF_USERS_ALLOW_SIGN_UP=false \
    GF_AUTH_ANONYMOUS_ENABLED=false

USER 472
WORKDIR /usr/share/grafana
EXPOSE 3000

ENTRYPOINT ["/usr/share/grafana/bin/grafana"]
CMD ["server", "--homepath=/usr/share/grafana"]
