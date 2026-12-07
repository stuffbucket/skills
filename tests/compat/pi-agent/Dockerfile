# syntax=docker/dockerfile:1
ARG NODE_VERSION=24.22.3
ARG NODE_IMAGE_DIGEST=sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ARG MISE_VERSION=2026.12.2
ARG MISE_IMAGE_DIGEST=sha256:a10cf4151d6a109c4a13279bc05b5008c0b507966bd15c8997ce37bf96649d79

FROM jdxcode/mise:${MISE_VERSION}@${MISE_IMAGE_DIGEST} AS mise

FROM node:${NODE_VERSION}-bookworm-slim@${NODE_IMAGE_DIGEST}
COPY --from=mise /usr/local/bin/mise /usr/local/bin/mise

ARG PNPM_VERSION
ARG PI_VERSION=1.7.0
ENV MISE_DATA_DIR=/opt/mise MISE_CONFIG_DIR=/opt/mise/config PNPM_HOME=/opt/pnpm
ENV PATH=/opt/pnpm/bin:/opt/mise/shims:$PATH

# Pi installs the way the repository's own tooling does: pnpm from mise, resolving through the
# registry in the host's ~/.npmrc. The npmrc arrives as a build secret, so it never enters a layer.
# The slim image has no CA bundle, without which mise cannot fetch the Sigstore trust root and
# so cannot verify pnpm's release attestation.
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false \
    test -n "${PNPM_VERSION}" \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && mise use --global "pnpm@${PNPM_VERSION}" \
    && pnpm add --global "@earendil-works/pi-coding-agent@${PI_VERSION}" \
    && pnpm store prune

COPY probe.mjs /opt/stuffbucket-pi/probe.mjs
COPY live-probe.mjs /opt/stuffbucket-pi/live-probe.mjs

ENTRYPOINT ["node", "/opt/stuffbucket-pi/probe.mjs"]
