# syntax=docker/dockerfile:1

# ---- Build stage ----
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.build.json ./
COPY proto ./proto
COPY scripts ./scripts
COPY src ./src
RUN npm run build \
 && npm prune --omit=dev \
 && npm cache clean --force

# ---- Runtime stage: distroless, non-root ----
FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
ENV NODE_ENV=production \
    COUCHERS_GRPC_TARGET=api.couchers.org:8443

COPY --from=build --chown=nonroot:nonroot /app/node_modules ./node_modules
COPY --from=build --chown=nonroot:nonroot /app/dist ./dist
COPY --from=build --chown=nonroot:nonroot /app/proto/allowed-methods-v1.json ./proto/allowed-methods-v1.json
COPY --from=build --chown=nonroot:nonroot /app/proto/allowed-methods-v1-no-messages.json ./proto/allowed-methods-v1-no-messages.json
COPY --chown=nonroot:nonroot LICENSE README.md SECURITY.md ./

USER nonroot
EXPOSE 3000
# Remote Streamable HTTP mode; use `--transport stdio` for local CLI use.
ENTRYPOINT ["/nodejs/bin/node", "dist/index.js"]
CMD ["--transport", "http"]
