# ADR 0002: MCP TypeScript SDK v2 for both protocol eras

- Status: accepted
- Date: 2027-01-02

## Context

Clients are split between MCP 2026-07-28 and 2025-11-25.

## Decision

Use `@modelcontextprotocol/server` 2.x with `serveStdio` and `createMcpHandler({ legacy: 'stateless' })`. A factory builds a server per request over process-wide state. Tool schemas are advertised to the SDK, while validation runs in our own pipeline.

## Rationale

The v2 SDK is the supported line for 2026-07-28. Stateless legacy handling needs no session store. Validating in the pipeline gives every failure the same structured error shape.

## Consequences

Tool definitions are precomputed so per-request construction stays cheap. Clients that depend on sessions are not supported.
