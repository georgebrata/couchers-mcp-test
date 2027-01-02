# ADR 0010: Machine-checked release gate

- Status: accepted
- Date: 2027-01-02

## Context

Publishing depends on maintainer approval and manual client testing.

## Decision

Record both in `release-gate.json` and `tests/compat/results.json`. The release workflow checks them before anything else, binds approval to a hash of the allowlist, and also requires approval in a protected environment.

## Rationale

The conditions are explicit and auditable, and changing the allowlist invalidates the approval.

## Consequences

The gate records a human decision and cannot verify it. Repository permissions remain the real control.
