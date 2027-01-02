# Client compatibility checklist

Every check below must pass before a release. Record outcomes in [`results.json`](results.json)
and mirror each group's overall outcome in the `compatibility` block of
[`release-gate.json`](../../release-gate.json). `npm run release:gate` refuses to open while any
check is not `pass`.

## Preparation

1. Run `npm run test:conformance` and confirm that all automated protocol checks pass.
2. For local clients, use a scoped test key against a local Couchers backend
   (`npm run integration:up`) or the fake backend (`npm run dev:fake`).
3. For cloud clients, expose an HTTPS endpoint on port 443. Before maintainer approval, tunnel
   `npm run dev:fake` to a public HTTPS URL. The dev stack must then know its public URL, so start
   it with `MCP_PUBLIC_URL=https://<tunnel-host>`.
4. For each group fill in `testedBy`, `testedAt` (ISO date), `clientVersion` and
   `connectorVersion`. Set each check to `pass` or `fail` and explain failures in `notes`.

## `chatgpt`: ChatGPT (chatgpt.com)

Remote HTTPS on 443 with OAuth 2.1, PKCE and CIMD.

- [ ] `discovery`: adding the connector URL triggers the 401 challenge and metadata discovery.
- [ ] `oauth-sign-in`: the consent page shows the ChatGPT client host and sign-in completes.
- [ ] `tools-list-scoped`: only tools of the granted scopes are listed.
- [ ] `ping`: `couchers_ping` returns the signed-in member.
- [ ] `search`: a `couchers_search_users` or `couchers_search_events` call succeeds.

## `claude-web`: claude.ai and Claude Mobile

Remote HTTPS on 443 with OAuth 2.1, PKCE and CIMD.

- [ ] `cloud-connect`: a custom connector added on claude.ai reaches the server.
- [ ] `oauth-sign-in`: sign-in and consent complete.
- [ ] `tools-list`: the expected tools appear on web and mobile.
- [ ] `read-call`: a read call succeeds on web and mobile.
- [ ] `error-mapping`: a lookup of a missing member shows a `not_found` error.

## `claude-desktop`: Claude Desktop

Local stdio and remote HTTPS with OAuth 2.1.

- [ ] `clean-startup`: the server starts and the client log shows no JSON parse errors.
- [ ] `keychain`: the key stored with `couchers-mcp key set` is used without an environment variable.
- [ ] `scope-probe`: the server log contains `scope_probe.passed`.
- [ ] `read-call`: read calls succeed.
- [ ] `oauth-sign-in`: the remote connector completes OAuth sign-in.

## `grok`: Grok (grok.com and Grok CLI)

Remote HTTPS with OAuth 2.1 on grok.com; stdio and HTTP in the CLI.

- [ ] `connector-registration`: grok.com accepts the connector URL and completes OAuth.
- [ ] `read-call`: a tool call succeeds on grok.com and in the CLI.
- [ ] `cli-doctor`: `grok mcp doctor` reports the stdio server as healthy.
- [ ] `cli-http`: the CLI connects to the HTTP endpoint.

## `deepseek-harness`: DeepSeek Harness

Remote HTTPS through `@deepseek-ai/dsh-mcp-client` with the static bearer fallback.

- [ ] `tools-list`: tools are discovered.
- [ ] `read-call`: a read call succeeds.
- [ ] `bridge-documented`: the README still explains that DeepSeek API users need a client-side bridge.

## `kimi`: Kimi Code CLI and Kimi Hosted Agents

- [ ] `cli-connect`: an entry in `~/.kimi-code/mcp.json` connects over stdio.
- [ ] `oauth-sign-in`: the CLI completes OAuth against the HTTP endpoint.
- [ ] `hosted-toolset`: a Hosted Agent with an `mcp_servers` URL and `mcp_toolset` overrides calls tools.

## `cursor`: Cursor

Local stdio and remote HTTPS with OAuth 2.1.

- [ ] `toolset-filtering`: each of `profiles`, `inbox` and `events` exposes only its own tools.
- [ ] `error-display`: a structured error is shown and understood by the model.
- [ ] `pagination`: the model follows `page.next_cursor` to a second page.
- [ ] `oauth-sign-in`: the remote server completes OAuth sign-in.
