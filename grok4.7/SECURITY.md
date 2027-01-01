# Security

## Reporting

Report vulnerabilities privately to the maintainers of this repository. Do not file public issues for credential leaks or auth bypasses.

## Credential rules

- Never accept Couchers usernames or passwords.
- Never call `Auth/Authenticate`.
- Never send Couchers session cookies.
- Never pass `COUCHERS_API_KEY` from an MCP client to a remote server.
- Remote mode keeps the Couchers key in the server environment or secret store only.

## Residual key-lifecycle risk

Couchers API keys currently have a default 365-day lifetime and can only be revoked by Couchers administrators through `Admin/RevokeApiKey`. Until self-service revocation exists upstream:

1. Treat a leaked key as compromised immediately.
2. Contact Couchers maintainers via [https://couchers.org](https://couchers.org).
3. Include the member username and key creation timestamp so an admin can revoke the key.

## Startup scope probe

On startup the server calls `Blocking/GetBlockedUsers`, which is outside the v1 allowlist. Startup succeeds only if Couchers returns `PERMISSION_DENIED`. An unrestricted key aborts startup.

## Prompt injection

Member-authored text is untrusted. Warning envelopes reduce risk; they are not a hard boundary. Read-only Couchers tools do not prevent a malicious profile or message from steering a model toward other connected tools.

## last_active

Authenticated calls update presence. This server does not poll in the background.
