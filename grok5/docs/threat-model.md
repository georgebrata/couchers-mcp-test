# Threat model

## Assets

1. The Couchers API key.
2. Personal data of the operator and of other members.
3. OAuth grants, tokens, the operator passphrase, and the optional static token.
4. The integrity of the released package and image.
5. Couchers' capacity and the operator's standing on the platform.

## Trust boundaries

```mermaid
flowchart LR
  member[Other Couchers members] -->|untrusted text| backend[Couchers backend]
  subgraph host[Operator host]
    server[couchers-mcp]
    secret[(Key store)]
    secret --> server
  end
  backend <-->|gRPC over TLS| server
  server <-->|stdio or HTTPS + OAuth| client[MCP client]
  client <--> model[AI provider]
  client <--> other[Other tools]
  browser[Operator browser] -->|consent| server
  cimd[Client metadata hosts] -->|CIMD, JWKS| server
```

Assumptions: the host and the operator's browser are trusted. The MCP client is trusted to act for
the operator once authorized, but the model's output is not. Member-authored text is hostile.

## STRIDE analysis

### Spoofing

| Threat                                    | Mitigation                                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Attacker calls `/mcp`                     | Bearer token required on every request; only tokens issued by this server are accepted.                                                |
| Passphrase guessing                       | At least 14 characters, argon2id (64 MiB, 3 passes), 5 failures per address and 30 overall per 15 minutes, serialized checks.          |
| Stolen authorization code                 | PKCE S256 required, 60-second single-use codes, replay revokes the grant.                                                              |
| Malicious client impersonates a known one | Consent page shows the CIMD host and redirect host; self-registered clients are marked unverified; loopback redirects carry a warning. |
| Mix-up between authorization servers      | `iss` on every authorization response.                                                                                                 |
| Forged `X-Forwarded-For`                  | Ignored unless `MCP_TRUST_PROXY=true`; then only the hop added by the proxy is used.                                                   |
| DNS rebinding against a local server      | Host and Origin validation; loopback bind by default.                                                                                  |

### Tampering

| Threat                               | Mitigation                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| A bug or compromise triggers a write | Backend `allowed_methods`, typed gateway, per-tool scope, channel interceptor, lint rule on gRPC imports. |
| Over-privileged key                  | Startup probe fails closed.                                                                               |
| Forged or reused cursors             | HMAC over tool, filter fingerprint, depth, and token.                                                     |
| Cross-site consent submission        | CSRF token, Origin check, `SameSite=Lax` cookies, `frame-ancestors 'none'`.                               |
| Script injection in the consent page | All values escaped, no scripts, CSP `default-src 'none'`.                                                 |
| Hidden instructions in text          | Removal of control, bidirectional, and invisible characters; image syntax defanged.                       |
| Tampered OAuth state on disk         | AES-256-GCM.                                                                                              |
| Supply chain                         | Pinned dependencies and actions, no install scripts, signature audit, provenance, SBOM, Cosign.           |
| Upstream API drift                   | Hashed vendored protos, committed generated code, contract tests.                                         |

### Repudiation

| Threat                        | Mitigation                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Unexplained activity          | Structured logs with request IDs for tool calls, grants, denials, and failed logins. Couchers records API calls and the `User-Agent`. |
| Unclear approval of a release | `release-gate.json` requires an approver, a date, and an evidence link, and is versioned in Git.                                      |

### Information disclosure

| Threat                              | Mitigation                                                                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Excess fields returned              | Explicit projections and strict output schemas.                                                                                  |
| Private messages exposed by default | Message tools unregistered, their RPCs removed from the runtime allowlist, previews and notification bodies withheld.            |
| Secrets or personal data in logs    | Fixed log fields, `Secret` wrapper, redaction of known secrets and sensitive proto fields, generic error text.                   |
| Token passthrough                   | Inbound credentials are stripped; outbound metadata is rebuilt from scratch.                                                     |
| Token used at another resource      | Audience must equal the canonical `/mcp` URL.                                                                                    |
| Stolen refresh token                | Rotation on use; reuse revokes the grant; 30-day maximum.                                                                        |
| SSRF through client metadata        | HTTPS on 443 only, single DNS resolution, special-purpose ranges blocked, pinned connection, no redirects, size and time limits. |
| Key sent to the wrong host          | Target fixed to Couchers or loopback; plaintext only on loopback in stdio mode.                                                  |
| Tracking links in notifications     | Only `https://couchers.org` links without query strings.                                                                         |
| Cross-tool exfiltration             | Minimization, toolsets, scopes, untrusted-content envelope. Residual risk remains.                                               |
| Data at rest                        | No member data is stored or cached.                                                                                              |

### Denial of service

| Threat                       | Mitigation                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| Request floods               | Per-address HTTP limit, 256 KiB body limit, header and request timeouts.                                  |
| Registration floods          | 10 per address and 50 overall per hour; at most 100 clients, evicting unused ones first; can be disabled. |
| Memory growth                | Bounded stores, limiters, and queues.                                                                     |
| Oversized upstream content   | 8 MiB gRPC limit, 8 KiB per field, about 100 KiB of text per response.                                    |
| Slow backend                 | 10-second attempts in a 20-second budget, cancellation propagation.                                       |
| Exhausting Couchers quota    | Local token buckets, concurrency cap, cooldown after `RESOURCE_EXHAUSTED`.                                |
| Login lockout by an attacker | Accepted trade-off; existing grants are unaffected.                                                       |

### Elevation of privilege

| Threat                          | Mitigation                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------- |
| Client exceeds granted scopes   | Effective tools are the intersection of configuration, scopes, and `?toolsets=`. |
| Disabled tool invoked directly  | Disabled tools are not registered.                                               |
| Container escape                | Distroless, non-root, read-only filesystem, no capabilities.                     |
| Probe path reused after startup | The permit is consumed at startup and revoked on first regular call.             |
| Release without approval        | Release gate, protected environment, `private` package flag.                     |

## Review triggers

Revisit this model before adding write tools, multi-user hosting, new outbound fetches, or
persistence of member data.
