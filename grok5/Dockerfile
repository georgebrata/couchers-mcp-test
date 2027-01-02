# Production dependencies are pure JavaScript, so both build stages run natively on the build host.

FROM --platform=$BUILDPLATFORM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY scripts/clean.mjs scripts/
COPY src/ src/
RUN npm run build

FROM --platform=$BUILDPLATFORM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# The only optional dependency is the desktop keychain binding.
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
  && mkdir -p /state

FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe
LABEL org.opencontainers.image.title="couchers-mcp" \
  org.opencontainers.image.description="Unofficial read-only MCP server for Couchers.org" \
  org.opencontainers.image.source="https://github.com/georgebrata/couchers-mcp-test" \
  org.opencontainers.image.licenses="MIT"
WORKDIR /app
ENV NODE_ENV=production \
  MCP_HOST=0.0.0.0 \
  MCP_PORT=8787
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE README.md SECURITY.md ./
COPY proto/allowed-methods-v1.json proto/LICENSE-upstream.md ./proto/
# Mount point for the optional encrypted OAuth state volume.
COPY --from=deps --chown=65532:65532 /state /var/lib/couchers-mcp
USER 65532:65532
EXPOSE 8787
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:'+(process.env.MCP_PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/nodejs/bin/node", "/app/dist/index.js"]
CMD ["--transport", "http"]
