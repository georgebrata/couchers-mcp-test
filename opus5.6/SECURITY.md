# Security

## Revoking a key

Couchers admins revoke an API key by **username** and the key's **first 4 characters** (`key_prefix`). Send those two values, not the creation time.

If a key may have leaked:

1. Ask an admin to revoke it with the username and `key_prefix`.
2. Delete the local copy: `couchers-mcp key delete`, and unset `COUCHERS_API_KEY`.
3. Restart any AI app that launched the stdio server.

## What this server refuses

- Unrestricted keys. Startup or first-call probe: `Blocking/GetBlockedUsers` must return `PERMISSION_DENIED`.
- Write methods. The generated client contains only the allowlisted read RPCs plus the probe.
- Returning the Couchers key to a client. A client that sends the key as a bearer token gets 401.

## Remaining risks

- Prompt injection is reduced, not prevented. A hostile profile can still try to steer an assistant that has other tools.
- Message text, when enabled, is sent to the AI provider.
- User searches are logged by Couchers.
- CIMD fetches are SSRF-protected by `oidc-provider`, but that protection turns off if `NODE_USE_ENV_PROXY=1`. The HTTP server refuses to start in that mode.
- The key check cannot prove a key is limited to exactly these 24 methods. Request that list explicitly.

## Reporting

Report vulnerabilities privately to the repository owner. Do not open a public issue that includes a live API key.
