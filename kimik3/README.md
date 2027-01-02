# couchers-mcp (kimik3 build)

**Unofficial, read-only-by-default [Model Context Protocol](https://modelcontextprotocol.io) connector for [Couchers.org](https://couchers.org).** It gives AI assistants (ChatGPT, Claude, Grok, Cursor, DeepSeek Harness, Kimi Code) structured, least-privilege access to **your own** Couchers.org account over the platform's official typed gRPC API — never HTML scraping, never your password, never browser cookies.

- **22 read-only tools** across three opt-in toolsets (`profiles`, `inbox`, `events`), backed by **24 distinct gRPC methods** enforced server-side by Couchers' `allowed_methods` API-key scoping.
- **MCP 2026-07-28** via `@modelcontextprotocol/server` v2, with `legacy: 'stateless'` fallback for 2025-11-25 clients.
- **Dual transport**: local **stdio** (`npx`) and remote **Streamable HTTP over HTTPS** with **MCP OAuth 2.1 + PKCE** (RFC 9728/8414/9207, CIMD + DCR).
- Private message-content tools are **disabled by default**; write tools are **not part of this build at all**.

> ⚠️ **Unofficial project.** Not affiliated with or endorsed by Couchers.org. Usage of Couchers.org is governed by its [Terms of Service](https://couchers.org/terms). Public release is gated on maintainer approval of an API-key issuance path — see [`docs/release-gate.md`](docs/release-gate.md).

---

## ⚠️ Read this first: "read-only" is not invisible

Every authenticated call to Couchers — including read-only ones from this server — updates your account's **`last_active` timestamp** (throttled upstream to at most once every 5 minutes). **Hosts and surfers can see when you were recently active.** This server never polls in the background, but _you_ are responsible for any agent, cron, or digest workflow you point at it: each check-in makes you look online.

Additional things to know before connecting:

- **Your data goes to your AI provider.** Member profiles, bios, references, and (if you opt in) private messages are sent to whichever AI service your MCP client belongs to (OpenAI, Anthropic, xAI, DeepSeek, Moonshot…), which may process them outside the EU/EEA. See [`docs/privacy.md`](docs/privacy.md).
- **Member-authored text is untrusted.** All profile/message/reference content is wrapped in an envelope marking it as untrusted third-party data. This _reduces_ prompt-injection risk but cannot eliminate it — never let an assistant forward this data to other tools without your explicit instruction.
- **API keys live 365 days and are admin-revoked only** (today). See [How to request key revocation](#how-to-request-key-revocation).

## Requirements

- **Node.js 22 LTS** (`nvm use` reads `.nvmrc`)
- A **Couchers.org API key scoped to the 24 read-only methods** in [`proto/allowed-methods-v1.json`](proto/allowed-methods-v1.json) (or the 21-method no-messages variant). Keys are currently issued by Couchers maintainers — self-service issuance is the subject of the Phase 0 RFC. **Do not use an unrestricted key: the server refuses to start with one.**

## Quickstart (local stdio)

```bash
git clone <this-repo> && cd kimik3
nvm use
npm ci
npm run build
```

Configure your MCP client (Claude Desktop, Cursor, Grok CLI, Kimi Code):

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

Instead of the environment variable you may store the key in your OS keychain
(service `couchers-mcp`, account `COUCHERS_API_KEY`; via `@napi-rs/keyring`).

For a local checkout (instead of `npx`), point `command` at `node` and `args` at
`["/path/to/kimik3/dist/index.js", "--transport", "stdio"]`.

## Remote mode (Streamable HTTP + OAuth 2.1)

For cloud MCP clients (ChatGPT, claude.ai/mobile, grok.com, Kimi Code, Cursor),
run the server behind HTTPS on port 443 and let clients authenticate with
**MCP OAuth 2.1 + PKCE** — the Couchers API key stays strictly in the server's
own environment (zero client passthrough):

```bash
COUCHERS_API_KEY=... \
COUCHERS_PUBLIC_URL=https://mcp.example.org \
COUCHERS_HTTP_PORT=3000 \
MCP_OPERATOR_PASSPHRASE_HASH='scrypt:16384:<salt>:<hash>' \
node dist/index.js --transport http
```

Client config:

```json
{
  "mcpServers": {
    "couchers": {
      "type": "streamable-http",
      "url": "https://mcp.example.org/mcp"
    }
  }
}
```

The first connection redirects the operator (you) to a consent page on the
server; after passphrase sign-in the client receives scoped tokens
(`couchers:profiles`, `couchers:inbox`, `couchers:events`, optionally
`couchers:messages`). Generate a passphrase hash with
`node -e "import('./dist/auth/passphrase.js').then(m => console.log(m.hashPassphrase(process.argv[1])))" <passphrase>`.

For non-OAuth harnesses (e.g. DeepSeek Harness) you may optionally set a
separate **MCP-server-only** static bearer via `MCP_SERVER_TOKEN` — never pass
`COUCHERS_API_KEY` from a client.

A multi-stage, non-root **distroless** image is provided (`Dockerfile`), and
`/healthz` + `/readyz` endpoints are available for orchestration.

## Configuration reference

| Variable                                              | Default                 | Meaning                                                                                 |
| ----------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------- |
| `COUCHERS_API_KEY`                                    | —                       | 24-method scoped Couchers API key (or OS keychain)                                      |
| `COUCHERS_GRPC_TARGET`                                | `api.couchers.org:8443` | gRPC endpoint                                                                           |
| `COUCHERS_INSECURE_LOCALHOST`                         | `false`                 | Allow plaintext gRPC to a **loopback** target only (local Docker dev stack)             |
| `COUCHERS_PIN_ISRG_ROOT`                              | `false`                 | Pin ISRG roots instead of the system trust store (opt-in; can break on chain rotations) |
| `COUCHERS_TOOLSETS`                                   | `profiles,inbox,events` | Comma-separated tool partition                                                          |
| `COUCHERS_ENABLE_MESSAGES`                            | `false`                 | Register the 3 private message-content tools                                            |
| `COUCHERS_ENABLE_WRITES`                              | `false`                 | Reserved for v2 — **this build registers no write tools regardless**                    |
| `COUCHERS_RATE_PER_TOOL_PER_MINUTE`                   | `20`                    | Client-side per-tool token bucket                                                       |
| `COUCHERS_RATE_AGGREGATE_PER_MINUTE`                  | `60`                    | Client-side aggregate token bucket                                                      |
| `COUCHERS_RATE_MAX_CONCURRENCY`                       | `3`                     | Max in-flight RPCs                                                                      |
| `COUCHERS_HTTP_PORT` / `COUCHERS_HTTP_HOST`           | `3000` / `127.0.0.1`    | HTTP bind                                                                               |
| `COUCHERS_PUBLIC_URL`                                 | `http://127.0.0.1:3000` | Canonical external URL (OAuth issuer)                                                   |
| `MCP_OPERATOR_PASSPHRASE(_HASH)`                      | —                       | Operator sign-in for the OAuth consent page (required in http mode)                     |
| `MCP_SERVER_TOKEN`                                    | —                       | Optional static bearer fallback for non-OAuth harnesses                                 |
| `COUCHERS_OAUTH_DCR`                                  | `true`                  | Enable Dynamic Client Registration                                                      |
| `COUCHERS_CIMD_ALLOWED_HOSTS`                         | —                       | Optional allowlist for CIMD metadata hosts                                              |
| `COUCHERS_AUTH_STATE_DIR` / `COUCHERS_AUTH_STATE_KEY` | —                       | Optional encrypted-at-rest OAuth grant persistence                                      |
| `COUCHERS_LOG_LEVEL`                                  | `info`                  | pino level (all logs go to **stderr**)                                                  |

## Security model (summary)

- **Server-side least privilege**: the API key's backend `allowed_methods` scope blocks write RPCs even if this process is compromised; a **runtime allowlist** and a **wire-level guard interceptor** enforce the same 24 methods in-process.
- **Startup unrestricted-key probe**: at boot the server calls `Blocking/GetBlockedUsers` — deliberately _outside_ the allowlist — and **refuses to start unless the backend answers `PERMISSION_DENIED`**, catching accidentally unrestricted keys (`allowed_methods or None` pitfall).
- **Zero token passthrough**: `COUCHERS_API_KEY` is only ever read from the server environment/keychain and is never accepted from MCP clients.
- **Data minimization**: minimal-field projections (no home addresses, contact details, precise coordinates, or avatar URLs by default), 8 KB free-text caps, control/bidi-character stripping, and an `_security: untrusted_third_party_member_data` envelope on every payload.
- **No member-data persistence**: no database, no disk cache of profiles or messages; logs are PII/secret-redacted.
- **Rate limiting**: conservative client-side token buckets (20/min per tool, 60/min aggregate, concurrency 3) well below Couchers' Valkey ceilings; single-page responses, never auto-pagination.

See [`SECURITY.md`](SECURITY.md) for the full model, disclosure policy, and revocation procedure, and [`docs/architecture.md`](docs/architecture.md) for the component diagram.

## How to request key revocation

Today Couchers API keys have a 365-day TTL and can only be revoked by Couchers
admins (`Admin/RevokeApiKey`). If your key may be exposed, contact the
Couchers maintainers via <https://couchers.org> with **your member username and
the key's creation timestamp** and ask them to revoke it immediately. Until
self-service revocation exists upstream, treat key storage accordingly.

## Development

```bash
npm run proto:sync      # vendor protos from the pinned upstream commit
npm run proto:gen       # regenerate src/gen (buf + ts-proto)
npm run check           # lint + typecheck + tests with coverage
npm run dev:fake        # fake backend + HTTP server on :3000 for manual testing
npm run test:conformance  # official MCP conformance scenarios (both spec eras)
```

- Default tests are **fully mocked** and never contact `api.couchers.org`; the e2e suites run against an in-process fake gRPC backend.
- Opt-in integration tests against the Couchers local Docker stack: `COUCHERS_INTEGRATION=1 COUCHERS_TEST_SCOPED_KEY=... COUCHERS_TEST_UNRESTRICTED_KEY=... npm run test:integration`.
- Proto drift is checked weekly by CI (`.github/workflows/kimik3-proto-drift.yml`).

## License

MIT — matching upstream [Couchers-org/couchers](https://github.com/Couchers-org/couchers). Vendored `.proto` files remain the work of the Couchers.org project (see [`proto/LICENSE-upstream.md`](proto/LICENSE-upstream.md)).
