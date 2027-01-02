# Security policy

## Scope

This is a local, single-operator, read-only connector. It keeps a Couchers API key in the operator's process or OS keychain, projects upstream responses through explicit field selections, and exposes only the RPCs in the checked-in manifest. It has no remote listener, no Couchers password flow, and no write RPCs.

## Reporting a vulnerability

Do not include API keys, member records, message text, OAuth data, or other personal data in a report. Use the repository's private vulnerability reporting channel when available. If no private channel is enabled, contact the repository maintainer privately and request a secure reporting route. Do not open a public issue with sensitive details.

Reports should include the affected version/commit, the security boundary involved, a minimal reproduction using fictional data, and the impact. The maintainer should acknowledge receipt, assess affected releases, prepare a fix, and coordinate disclosure with the reporter.

## Credential response

If an API key is exposed, remove it from local files and environment configuration and request upstream revocation through the approved Couchers channel. Do not paste the key into a report. This connector cannot revoke a Couchers key. Rotate any OAuth or local secret independently if remote support is added later.

## Supported versions

Only the current unreleased working tree is tracked. There are no published artifacts or support commitments. The release record is blocked pending upstream approval and local/real-client validation.

## Security assumptions

- The operator has authority to read the account represented by the server-side key.
- The upstream key is restricted to the approved read methods. Local allowlists and the denied-method canary are defense in depth, not proof of backend scope.
- The MCP client and connected AI provider can receive and process returned data. Tool output containing member-authored text remains untrusted even with the security marker.
- The local host, OS keychain, Node runtime, pinned dependencies, and MCP client are trusted.

See [docs/threat-model.md](docs/threat-model.md) for assets, trust boundaries, mitigations, and remaining risks.
