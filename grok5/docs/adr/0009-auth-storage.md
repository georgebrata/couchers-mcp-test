# ADR 0009: In-memory OAuth state with optional encryption at rest

- Status: accepted
- Date: 2027-01-02

## Context

OAuth grants need storage, and the project avoids databases.

## Decision

Keep bounded in-memory tables. Optionally persist clients, grants, and tokens to an AES-256-GCM encrypted file.

## Rationale

No infrastructure for the common case, and persistence for operators who want it.

## Consequences

Single replica only. Without persistence, clients reauthorize after a restart.
