# ADR 0003: buf and ts-proto with committed output

- Status: accepted
- Date: 2027-01-02

## Context

Upstream generates browser grpc-web code, which does not suit a Node server.

## Decision

Vendor only the needed protos from a pinned commit with per-file hashes. Generate with `@bufbuild/buf` and ts-proto, representing 64-bit integers as strings. Emit auth levels, rate limits, and sensitive fields as metadata. Commit the output.

## Rationale

buf installs through npm and needs no system `protoc`. Committed output makes reviews and builds independent of the generator. buf is pinned to 1.72 to keep working on older macOS.

## Consequences

CI fails when generated code is stale. Large generated diffs appear on upstream updates.
