# Architecture

couchers-mcp is a single-process TypeScript (Node.js 22) MCP server speaking
MCP 2026-07-28 via `@modelcontextprotocol/server` v2, with a
`legacy: 'stateless'` fallback for 2025-11-25 clients.

```mermaid
flowchart TB
    subgraph clients [MCP Hosts]
        stdioClient["Claude Desktop / Cursor / Grok CLI / Kimi Code (stdio)"]
        httpClient["ChatGPT / claude.ai / grok.com (HTTPS 443)"]
    end

    subgraph server [couchers-mcp]
        subgraph transport [Transport Layer]
            stdioT["stdio.ts — serveStdio (legacy: serve)"]
            httpT["http.ts — createMcpHandler (legacy: stateless)"]
            oauth["auth/oauth.ts — OAuth 2.1 + PKCE, RFC 9728/8414/9207, CIMD/DCR"]
        end
        subgraph guard [Guardrails]
            probe["scope-probe.ts — Blocking/GetBlockedUsers must DENY"]
            allow["allowlist.ts — 24-method runtime gate"]
            env2["envelope.ts — untrusted framing + projections + 8KB caps"]
            redact["redaction.ts — PII/secret log scrubbing"]
            rl["rate-limiter.ts — token buckets + concurrency"]
        end
        tools["tools/ — 22 tools, 3 toolsets, Zod v4"]
        gw["grpc/gateway.ts + channel.ts — ts-proto stubs, Bearer metadata, TLS"]
    end

    backend["Couchers.org backend api.couchers.org:8443 — allowed_methods, Valkey RL, last_active touch"]

    stdioClient --> stdioT
    httpClient --> oauth --> httpT
    stdioT --> probe
    httpT --> probe
    probe --> allow --> env2 --> tools
    tools --> rl --> gw --> backend
    redact -.-> stdioT
    redact -.-> httpT
```

## Layers

1. **Transports** (`src/transports/`): stdio (JSON-RPC on stdin/stdout, all
   logs on stderr) and Streamable HTTP (`/mcp`) with `Host`/`Origin` DNS
   rebinding checks, `/healthz` + `/readyz`, per-IP request throttling.
2. **OAuth 2.1 authorization server** (`src/auth/`): `oidc-provider`-backed,
   PKCE-S256-only, opaque 15-minute access tokens, rotating refresh tokens on
   30-day grants, RFC 9728 protected-resource metadata, RFC 8414 AS metadata,
   RFC 9207 `iss`, CIMD + DCR with an SSRF-hardened metadata fetcher, and a
   passphrase-protected operator consent page (CSRF, `X-Frame-Options: DENY`).
   An optional static bearer (`MCP_SERVER_TOKEN`) exists solely for non-OAuth
   harnesses.
3. **Guardrails** (`src/security/`): startup unrestricted-key probe, runtime
   24-method allowlist, untrusted-data envelope with minimal projections and
   field caps, HMAC-signed pagination cursors bound to the query filters, and
   credential resolution from env/keychain only.
4. **Tool registry** (`src/tools/`): 22 tools declared with Zod v4 input
   schemas and output schemas; every response is validated against its output
   schema before leaving the process (a projection bug becomes a structured
   error, never a data leak). Toolsets (`profiles` 9, `inbox` 6+3 opt-in,
   `events` 4) are selected via `COUCHERS_TOOLSETS`, per-request `?toolsets=`,
   or OAuth scopes.
5. **gRPC client** (`src/grpc/`): one `@grpc/grpc-js` channel with a guard
   interceptor that rejects non-allowlisted paths on the wire and replaces all
   outgoing metadata with the server-held Bearer credential. TLS uses the
   system trust store by default (opt-in ISRG pinning); plaintext is only
   possible to loopback targets behind `COUCHERS_INSECURE_LOCALHOST=true`.
   Token-bucket rate limiting, concurrency guard, and single-retry jittered
   backoff for transient statuses on idempotent reads.

## Protobuf pipeline

`proto/UPSTREAM_PIN.json` pins `Couchers-org/couchers@8d8c81cb…`.
`scripts/sync-protos.mjs` vendors the 21 required `.proto` files (following
`import` statements, SHA-256-verified) plus ISRG roots;
`scripts/gen-protos.mjs` compiles them with buf + ts-proto
(`outputServices=grpc-js`, `forceLong=string` — 64-bit IDs travel as strings)
into `src/gen/`, and extracts auth levels, rate limits and sensitive-field
metadata from the compiled descriptors into `proto-meta.ts`. CI verifies
hashes and regenerated output; a weekly workflow checks upstream drift.

## Error model

gRPC `ServiceError` codes map to six structured MCP error categories
(`auth_error`, `scope_error`, `rate_limited`, `validation_error`, `not_found`,
`upstream_unavailable`) with `isError: true` and non-leaking guidance;
backend error details are only forwarded for short single-line validation
messages.

## v2 write seam

`src/approvals/` holds only the pending-action types for the future
out-of-band, model-inaccessible approval page (PDF §5.4). v1 registers no
write tools; `COUCHERS_ENABLE_WRITES` has no effect in this build.
