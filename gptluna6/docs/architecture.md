# Architecture

```mermaid
flowchart LR
  C[MCP client] -->|stdio JSON-RPC| S[Tool registry and schema validation]
  S --> P[Access and feature gates]
  P --> G[Typed RPC gateway]
  G --> A[Exact active method allowlist]
  A --> T[gRPC TLS channel]
  T --> U[Couchers API]
  U --> R[Explicit response projection]
  R --> E[Bounded trust envelope]
  E --> C
  K[Local keychain, file or environment] --> T
```

## Request path

The stdio transport creates an MCP server with only the configured tools. Zod validates each input before the handler runs. A tool has a fixed method list and cannot select a service or method from caller data. The gateway checks the active manifest again, serializes with the pinned generated protobuf codec, applies rate and concurrency limits, and uses a bounded gRPC deadline. The channel interceptor is the final method guard and replaces metadata with the server-held bearer key.

The startup scope probe is the only out-of-manifest RPC. It is allowed once and startup continues only when the upstream returns `PERMISSION_DENIED`. It can detect an obviously broad key, but it does not establish that the key allows every expected read and nothing else.

## Tool access

The default toolset is `profiles`. `inbox` and `events` are enabled through `COUCHERS_TOOLSETS`. Message-body tools are removed unless `COUCHERS_ENABLE_MESSAGES=true`. Writes are not represented in the generated method map or registry and configuration rejects write enablement.

## Pagination and response handling

Page tokens are opaque to the connector. The client receives an HMAC-signed cursor bound to the tool and normalized filters, with a one-hour expiry. Member search and reference listing stop after ten pages. One RPC page is fetched per tool call. All output fields are projected explicitly and user-authored text is sanitized, capped at 8 KiB per field, and marked as untrusted.

## Persistence and logs

The process does not persist member data. Logs are written to stderr and accept only a small safe field set. Responses and raw request arguments have no logging path. The default test workflow uses fictional fixtures and never contacts Couchers.

## Deferred deployment mode

Remote Streamable HTTP, OAuth, CIMD/DCR, state encryption, proxy trust, container deployment, and per-client token scopes are not implemented in the local phase. They require a separate reviewed implementation before the connector can bind a network listener.
