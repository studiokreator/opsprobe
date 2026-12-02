# syntax=docker/dockerfile:1.7

# Global build args (available to all stages)
ARG APP_VERSION=1.1.0
ARG BUILD_ID=local
ARG GIT_COMMIT=unknown
ARG BUILD_TIMESTAMP=unknown

FROM node:26-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY tsconfig.json tsconfig.web.json ./
COPY src ./src
COPY web ./web
COPY public ./public
RUN npm run build

FROM deps AS production-deps
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:26-alpine AS runtime
# Redeclare global args for use in this stage
ARG APP_VERSION
ARG BUILD_ID
ARG GIT_COMMIT
ARG BUILD_TIMESTAMP
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION} \
    BUILD_ID=${BUILD_ID} \
    GIT_COMMIT=${GIT_COMMIT} \
    BUILD_TIMESTAMP=${BUILD_TIMESTAMP}
LABEL org.opencontainers.image.title="OpsProbe" \
      org.opencontainers.image.description="Lightweight, secure, self-hosted infrastructure testing and diagnostics tool" \
      org.opencontainers.image.url="https://studiokreator.com/" \
      org.opencontainers.image.source="https://github.com/studiokreator/opsprobe" \
      org.opencontainers.image.vendor="Kreator" \
      org.opencontainers.image.authors="Kreator" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${APP_VERSION}"
WORKDIR /app
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=production-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/public ./public
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "dist/server.js"]
