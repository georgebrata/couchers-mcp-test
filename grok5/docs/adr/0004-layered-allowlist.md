# ADR 0004: Layered enforcement of the read-only allowlist

- Status: accepted
- Date: 2027-01-02

## Context

The connector must not be able to modify a Couchers account, even through a bug.

## Decision

Rely on backend `allowed_methods` and enforce the same list in a typed gateway, a per-tool view, and a channel interceptor. Probe an out-of-scope read at startup and fail closed. Send the bearer in interceptor metadata.

## Rationale

An empty `allowed_methods` list silently grants full access upstream. Independent layers cover mistakes in any one of them. grpc-js call credentials do not work on plaintext channels used for local testing.

## Consequences

The probe cannot prove exact scoping. Adding a tool requires touching the manifest, the method table, and the contract test.
