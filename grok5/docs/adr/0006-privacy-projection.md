# ADR 0006: Explicit projections and gated message content

- Status: accepted
- Date: 2027-01-02

## Context

Upstream responses contain more personal data than an assistant needs, including message previews inside metadata calls.

## Decision

Copy named fields into strict output schemas. Gate message content behind one switch that controls tool registration, the runtime allowlist, previews, and notification bodies. Use an allowlist of notification topics.

## Rationale

New upstream fields and topics stay hidden until reviewed.

## Consequences

Each new field needs a deliberate change. Message previews still reach process memory.
