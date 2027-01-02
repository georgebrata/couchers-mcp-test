# ADR 0001: Node 24 and TypeScript

- Status: accepted
- Date: 2027-01-02

## Context

The specification recommends Node 22. Local users expect a one-command install on macOS, Linux, and Windows.

## Decision

Use Node 24 LTS (24.11 or later), ESM, and strict TypeScript 6.0.

## Rationale

Node 22 reaches end of life in April 2027. Node 24.11 provides built-in argon2 and `tls.getCACertificates`. TypeScript 6 is the newest release supported by typescript-eslint. Python was a sound alternative close to the Couchers backend, but distribution through `npx` is simpler for end users.

## Consequences

One runtime to support. Production dependencies are pure JavaScript, which keeps multi-arch images cheap to build.
