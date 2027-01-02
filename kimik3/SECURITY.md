# Security policy

## Scope

couchers-mcp is an unofficial, read-only-by-default MCP connector for a
member's own Couchers.org account. This document covers the connector itself;
the Couchers.org platform is covered by its own policies at
<https://couchers.org>.

## Reporting a vulnerability

Please report vulnerabilities privately by opening a **GitHub Security
Advisory** on this repository (or by contacting the maintainers through the
channel listed in the repository profile). Do not open public issues for
security reports. We aim to acknowledge reports within 72 hours and to ship a
fix or mitigation within 14 days for high-severity issues.

When reporting, include: affected version/commit, transport mode
(stdio/http), whether `COUCHERS_ENABLE_MESSAGES` was on, and a minimal
reproduction. Never include a live Couchers API key in a report.

## Threat model & key controls

| Threat                                                               | Control                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Over-privileged API key (upstream `allowed_methods or None` pitfall) | Startup probe against `Blocking/GetBlockedUsers`; startup **aborts** unless the backend returns `PERMISSION_DENIED`                                                                                                                                                                      |
| Write access via compromised MCP process                             | Backend `allowed_methods` scoping (24 read-only RPCs) + runtime allowlist + wire-level guard interceptor; **no write tools exist in this build**                                                                                                                                         |
| Upstream token passthrough                                           | `COUCHERS_API_KEY` only from server env/OS keychain; client-supplied credentials are never accepted or forwarded                                                                                                                                                                         |
| Prompt injection via member-authored text                            | Minimal-field projections, opt-in message content, 8 KB field caps, control/bidi stripping, `_security: untrusted_third_party_member_data` envelope on every payload. **This reduces but cannot eliminate cross-tool exfiltration risk — treat it as defense in depth, not a boundary.** |
| Secret/PII leakage into logs                                         | pino redaction of credentials, OAuth tokens, and member PII fields; tool payloads are never logged; only error _classes_ are logged                                                                                                                                                      |
| DNS rebinding on the HTTP transport                                  | `Host`/`Origin` validation with 403; loopback-only defaults                                                                                                                                                                                                                              |
| SSRF via CIMD metadata fetch                                         | https-only, private/loopback IP block (DNS-resolved), redirect cap, size cap, timeout, optional host allowlist                                                                                                                                                                           |
| OAuth token theft                                                    | Opaque access tokens (15 min TTL), rotating refresh tokens bound to 30-day grants, PKCE S256 required, RFC 9207 `iss`, revocation endpoint, optional encrypted-at-rest grant store                                                                                                       |
| Brute force on the operator consent page                             | Per-IP login throttling, scrypt passphrase hashing, CSRF tokens, `X-Frame-Options: DENY`, strict CSP                                                                                                                                                                                     |
| Rate-limit abuse of upstream                                         | Client-side token buckets far below Valkey ceilings, adaptive cooldown on `RESOURCE_EXHAUSTED`, no auto-pagination                                                                                                                                                                       |

## Key lifecycle & residual risks

- **365-day TTL, admin-only revocation.** Until upstream ships self-service
  revocation, a leaked key remains usable for its full lifetime unless a
  Couchers admin revokes it. Request revocation via <https://couchers.org>
  with your member username and the key creation timestamp.
- **`last_active` side effect.** Authenticated reads update your visible
  last-active time (≤ once per 5 minutes upstream). Do not wire unattended
  polling into this server if appearing "recently active" matters to you.
- **AI provider data transfer.** Tool results are sent to whichever AI
  provider your MCP client uses; see `docs/privacy.md`.

## Hardening checklist for operators

1. Provision keys from `proto/allowed-methods-v1.json` (or the
   `-no-messages` variant) — never unrestricted keys.
2. Keep `COUCHERS_ENABLE_MESSAGES=false` unless you specifically need
   message content, and understand it is sent to your AI provider.
3. Run the HTTP transport behind TLS on port 443 with a real hostname in
   `COUCHERS_PUBLIC_URL`; keep `MCP_SERVER_TOKEN` unset unless a non-OAuth
   harness requires it.
4. Prefer the OS keychain over environment variables for `COUCHERS_API_KEY`.
5. Set `COUCHERS_AUTH_STATE_DIR`/`COUCHERS_AUTH_STATE_KEY` if OAuth grants
   should survive restarts (encrypted at rest); otherwise grants are
   memory-only.
6. Review `docs/release-gate.md` before any public deployment.
