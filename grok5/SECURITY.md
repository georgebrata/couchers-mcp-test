# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through
[GitHub private vulnerability reporting](https://github.com/georgebrata/couchers-mcp-test/security/advisories/new).
Please do not open a public issue. Include the version, the transport in use, and steps to
reproduce. Do not include real API keys or other members' data.

We aim to acknowledge reports within 7 days and to agree on a disclosure date with you. If the
issue is in Couchers itself, report it to the Couchers team at `support@couchers.org`.

Only the latest release receives security fixes.

## API keys

- Use a key whose `allowed_methods` match `couchers-mcp allowed-methods`. Couchers enforces that
  list on its servers, so a leaked key still cannot write to your account.
- Keys are valid for **365 days** by default. Ask for a shorter lifetime if you can.
- Only Couchers administrators can issue, list, or revoke keys. There is no self-service.
- couchers-mcp accepts API keys only. It never handles Couchers passwords or browser cookies.

### How to request key revocation

1. Stop every couchers-mcp instance that uses the key.
2. Contact Couchers through [couchers.org](https://couchers.org) or `support@couchers.org`. Give
   your username, when the key was created, and its first four characters, which is how
   administrators identify a key. Never send the whole key.
3. Remove local copies with `couchers-mcp key delete` and from any secret store or client config.
4. After revocation, `couchers-mcp doctor` with the old key fails with an authentication error.

## What couchers-mcp protects

- **Read-only allowlist.** 24 gRPC methods are allowed. The typed gateway, a per-tool view, and a
  channel interceptor each enforce the list independently.
- **Startup scope check.** Before serving, the server calls `Blocking/GetBlockedUsers` and starts
  only if Couchers answers `PERMISSION_DENIED`.
- **Credential isolation.** The Couchers key stays on the server. Tokens and headers sent by MCP
  clients are never forwarded.
- **OAuth 2.1.** PKCE S256 for every client, audience-bound 15-minute access tokens, rotating
  refresh tokens with reuse detection, and consent on every authorization.
- **Data minimization.** Outputs are built field by field and validated against strict schemas.
- **Logs.** Only a fixed set of operational fields is logged, with a second redaction pass.

The [threat model](docs/threat-model.md) covers these in detail.

## Residual risks

- **Cross-tool exfiltration.** Read-only access stops changes inside Couchers. It does not stop
  text planted in a profile or message from persuading an assistant to send Couchers data through
  another tool, such as email, chat, a web request, or a rendered image. The `_security` envelope
  and sanitization reduce this risk and are not a security boundary.
- **Limits of the scope check.** The startup check detects unrestricted keys and keys that include
  `GetBlockedUsers`. It cannot prove that a scoped key holds exactly the 24 methods. A key that
  omits the probe method but includes write methods passes. The in-process allowlist still blocks
  those calls, but a leaked key of that kind could be abused directly.
- **Long-lived keys.** A leaked key remains usable until an administrator revokes it.
- **Message text in memory.** Even with messages disabled, Couchers includes the latest message in
  host request and thread responses, and in some notifications. couchers-mcp drops it before
  responding, but the process receives it.
- **Free text.** Members can put addresses, phone numbers, or other sensitive details in free-text
  fields that are returned.
- **AI provider exposure.** Anything returned is visible to the provider and subject to its terms.
- **Presence.** Calls update your visible `last_active` time.
- **Anti-scraping limits are soft.** Page and rate limits slow bulk collection. A determined user
  can vary queries or restart the process.
- **Host compromise.** Anyone who controls the machine or container can read the key from memory.
- **Static bearer token.** When enabled, `MCP_SERVER_TOKEN` is a long-lived credential with all
  enabled scopes.
- **Login lockout.** Repeated failed sign-ins can temporarily lock the operator out of new
  authorizations. Existing connections keep working.
- **Self-registered clients.** With dynamic registration, the client name is unverified. Check the
  redirect host on the consent page.
