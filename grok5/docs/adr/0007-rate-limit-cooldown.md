# ADR 0007: Cooldown instead of retry on rate limiting

- Status: accepted
- Date: 2027-01-02

## Context

The specification asks for exponential backoff on `RESOURCE_EXHAUSTED` and also forbids automatic retries.

## Decision

Never retry `RESOURCE_EXHAUSTED`. Open a process-wide cooldown that grows exponentially with jitter and fail locally with `retry_after_seconds`. Retry only transient errors, once.

## Rationale

This honors both requirements and protects the account's quota.

## Consequences

One limited method pauses all tools for up to two minutes.
