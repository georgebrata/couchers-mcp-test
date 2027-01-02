# ADR 0008: Embedded authorization server on oidc-provider

- Status: accepted
- Date: 2027-01-02

## Context

Cloud MCP clients require OAuth 2.1, and Couchers has no OAuth server.

## Decision

Embed `oidc-provider` for a single operator. Normalize client metadata so that real clients work: derive `application_type`, always allow refresh tokens, and drop fields that trigger extra fetches. Route all outbound fetches through an SSRF-safe fetcher.

## Rationale

A maintained implementation is safer than a hand-written one. An external identity provider would make self-hosting much harder. Published metadata from Claude, ChatGPT, and VS Code was verified against this setup.

## Consequences

A sizeable dependency. Library upgrades need the compatibility tests. Opaque tokens tie verification to one process.
