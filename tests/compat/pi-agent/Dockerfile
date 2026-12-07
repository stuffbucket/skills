ARG NODE_VERSION=24.22.3
ARG NODE_IMAGE_DIGEST=sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
FROM node:${NODE_VERSION}-bookworm-slim@${NODE_IMAGE_DIGEST}

ARG PI_VERSION=1.7.0
RUN npm install --global --ignore-scripts "@earendil-works/pi-coding-agent@${PI_VERSION}" \
    && npm cache clean --force

COPY probe.mjs /opt/stuffbucket-pi/probe.mjs
COPY live-probe.mjs /opt/stuffbucket-pi/live-probe.mjs

ENTRYPOINT ["node", "/opt/stuffbucket-pi/probe.mjs"]
