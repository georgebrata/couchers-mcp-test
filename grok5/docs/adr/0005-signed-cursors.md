# ADR 0005: Signed pagination cursors

- Status: accepted
- Date: 2027-01-02

## Context

Upstream pagination mixes opaque tokens, plain integers, and message IDs. Malformed tokens can cause internal errors, and unbounded paging enables scraping.

## Decision

Wrap every continuation in an HMAC-SHA256 cursor bound to the tool, the filters, and the depth. Derive the key from the API key with HKDF.

## Rationale

One uniform interface, early rejection of tampering, and enforceable page caps. A derived key keeps cursors valid across restarts of short-lived stdio processes.

## Consequences

Cursors are authenticated but readable. Changing filters mid-way requires starting over. The page cap slows scraping without preventing it.
