# RFC draft: scoped API keys and an MCP connector for Couchers.org

This is a draft for Couchers maintainers. Nothing here is implemented on the Couchers side yet.

## Problem

Members want to let an AI assistant read their Couchers data: profile, inbox metadata, events. Today the only API keys are created by admins, and an unrestricted key can call write methods. Handing that key to an assistant is not acceptable.

## Proposal

1. Let a member request a **read-only API key** limited to an explicit method list.
2. Publish that list as the v1 MCP allowlist (24 methods, or 21 if message bodies are excluded).
3. Add a client platform value for this connector. Today `x-couchers-client-platform` accepts only four built-in values, so this connector identifies itself with User-Agent `couchers-mcp/<version>`.
4. Keep write methods off the key until a later review.

## Requested allowlist

See `proto/allowed-methods-v1.json` in this repository.

## Out of scope for v1

- Sending messages or host requests
- Changing a profile
- Multi-user hosted MCP

## Ask

Please say whether a scoped key can be issued for a compatibility run, and whether the method names in the allowlist are acceptable.
