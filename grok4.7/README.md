# couchers-mcp (Grok 4.7)

This folder contains the Grok 4.7 implementation. Compare it with other model folders from the repository root using `node compare/run.mjs`.

Read-only [Model Context Protocol](https://modelcontextprotocol.io) connector for [Couchers.org](https://couchers.org). It talks to Couchers over official gRPC only. It never scrapes HTML, never asks for a Couchers password, and never sends browser cookies.

**Public npm / GHCR release is blocked** until Couchers maintainers confirm an approved API-key issuance path. Until then, use this repository locally against a scoped key or the Couchers Docker stack.

## What it does

- Local stdio transport for Claude Desktop, Cursor, Grok CLI, and Kimi Code
- Remote Streamable HTTP with MCP OAuth 2.1 + PKCE for ChatGPT, claude.ai, grok.com, and other remote hosts
- 22 read-only tools in three toolsets: `profiles`, `inbox`, `events`
- Private message-content tools stay off unless `COUCHERS_ENABLE_MESSAGES=true`

## last_active disclosure

Couchers updates `User.last_active` on every authenticated call, at most once every 5 minutes. Using this server makes the member appear recently active. Do not wire unattended cron jobs or background polls.

## Privacy

Tool results can include other members’ profiles, references, and, if enabled, private messages. Those payloads are sent to whichever AI provider you connect. Self-hosted personal use is your responsibility under the [Couchers Terms of Service](https://couchers.org/terms). Multi-user hosting is not supported.

## Quickstart (stdio)

1. Obtain a Couchers API key scoped to [`proto/allowed-methods-v1.json`](proto/allowed-methods-v1.json) (or the 21-method no-messages list).
2. Run:

```bash
export COUCHERS_API_KEY=...
npx -y couchers-mcp --transport stdio
```

Example client config:

```json
{
  "mcpServers": {
    "couchers": {
      "command": "npx",
      "args": ["-y", "couchers-mcp", "--transport", "stdio"],
      "env": {
        "COUCHERS_API_KEY": "${COUCHERS_API_KEY}",
        "COUCHERS_GRPC_TARGET": "api.couchers.org:8443",
        "COUCHERS_TOOLSETS": "profiles,inbox,events",
        "COUCHERS_ENABLE_MESSAGES": "false",
        "COUCHERS_ENABLE_WRITES": "false"
      }
    }
  }
}
```

## Remote HTTP + OAuth

```bash
export COUCHERS_API_KEY=...          # stays on the server; never send this from an MCP client
export COUCHERS_MCP_PUBLIC_URL=https://mcp.example.org
export COUCHERS_OPERATOR_PASSWORD_HASH="$(couchers-mcp hash-password 'choose-a-local-operator-password')"
couchers-mcp --transport http
```

Point the MCP client at `https://mcp.example.org/mcp`. Discovery starts at `/.well-known/oauth-protected-resource/mcp`. The operator password is **not** the Couchers password.

Optional `MCP_SERVER_TOKEN` is a separate static bearer for non-OAuth harnesses. It must never equal `COUCHERS_API_KEY`.

## Key revocation

Couchers API keys currently last 365 days and can only be revoked by Couchers admins. To request revocation, contact the maintainers via [https://couchers.org](https://couchers.org) with your username and the key creation timestamp.

## Development

```bash
npm install
npm run proto:sync
npm run proto:gen
npm test
```

Default CI runs mocked unit tests only and never calls `api.couchers.org`.

Integration tests are opt-in:

```bash
# from a Couchers checkout
docker compose -f app/docker-compose.yml up --build
COUCHERS_INTEGRATION=1 COUCHERS_GRPC_TARGET=localhost:1761 COUCHERS_INSECURE_LOCALHOST=true npm run test:integration
```

## License

MIT
