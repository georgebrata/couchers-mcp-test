# couchers-mcp

A read-only [Model Context Protocol](https://modelcontextprotocol.io) server that lets an AI
assistant look things up in **your own** [Couchers.org](https://couchers.org) account: profiles,
host requests, stays, events, and, if you opt in, private messages.

> **Unofficial project.** couchers-mcp is not affiliated with or endorsed by Couchers.org.
> Use of Couchers is governed by its [terms of service](https://couchers.org/terms).

> **Pre-release.** Couchers API keys are currently issued only by Couchers administrators. A public
> release waits for written approval from the Couchers maintainers (see [Release](#release)).
> Until then, try it with the [fake backend](#try-it-without-an-account).

## Read this first

### Read-only is still visible: `last_active`

Every authenticated call to Couchers, including read-only ones, updates your `last_active`
timestamp at most once every five minutes. Other members can see that you were recently active.
couchers-mcp never polls in the background, but a scheduled agent, digest, or cron job that calls
its tools will make you look online. The startup key check counts as one such call.

### Your data and other members' data go to your AI provider

Everything a tool returns is sent to the AI provider behind your client (for example OpenAI,
Anthropic, xAI, DeepSeek, or Moonshot). That includes profiles, bios, home descriptions,
references, and messages written by other people who did not choose to share them with that
provider.

- Enable only the [toolsets](#toolsets) you need.
- Private messages are off by default. Turn them on only if you accept that their content,
  including what others wrote to you, is processed by your AI provider.
- Member coordinates, photos, gender, and details about children are never returned. Your email
  and phone number and a host's home details are returned only on request.
- couchers-mcp stores and caches no member data and never logs tool arguments or results.

### Cross-border transfer

Your AI provider may process and retain this data outside your country, including outside the
EU/EEA. Check its retention, training, and data-location terms before connecting. Personal use
is your responsibility under the Couchers terms. **Do not host couchers-mcp for other people.**
Operating a shared instance makes you responsible for third-party personal data and requires
qualified legal advice (GDPR and similar laws) as well as upstream OAuth support from Couchers.

### Prompt injection

Profiles and messages are written by strangers and can contain instructions aimed at your
assistant. Results are labelled as untrusted, but labels do not prevent an assistant from passing
Couchers data to other tools in the same conversation, such as email, chat, or web browsing. Use
couchers-mcp in sessions without tools that can send data elsewhere, or require approval for them.

### How to request key revocation

Couchers API keys last 365 days by default, and only Couchers administrators can revoke them.
If a key may have leaked, or you no longer need it:

1. Stop couchers-mcp and remove the stored key (`couchers-mcp key delete`, or delete the secret).
2. Contact Couchers through [couchers.org](https://couchers.org) or `support@couchers.org` and ask
   for the API key to be revoked.
3. Include your username, the approximate time the key was created, and the first four characters
   of the key. **Never send the full key.**

See [SECURITY.md](SECURITY.md) for details.

## Quickstart

Requirements: Node.js 24.11 or later and a Couchers API key limited to the methods in
[`proto/allowed-methods-v1.json`](proto/allowed-methods-v1.json). couchers-mcp refuses
unrestricted keys and never asks for your Couchers password.

```sh
# Print the methods to request for your key (add --no-messages for the 21-method subset).
npx -y couchers-mcp allowed-methods

# Store the key in the OS keychain and verify it.
npx -y couchers-mcp key set
npx -y couchers-mcp doctor
```

Before publication, build from source and replace `npx -y couchers-mcp` with
`node /absolute/path/to/grok5/dist/index.js`:

```sh
npm ci
npm run build
```

### Try it without an account

```sh
npm ci
npm run build
npm run dev:fake
```

This starts a fake Couchers backend with fictional data and prints a stdio command, an HTTP
endpoint, and a one-time passphrase.

## Toolsets

| Toolset    | Tools | Contents                                                             |
| ---------- | ----- | -------------------------------------------------------------------- |
| `profiles` | 9     | Your account, member profiles, friends, member search, references    |
| `inbox`    | 6 + 3 | Host requests, stays, threads, notifications; 3 opt-in message tools |
| `events`   | 4     | Events, public trips, communities                                    |

`COUCHERS_TOOLSETS=profiles,events` narrows the set. `COUCHERS_ENABLE_MESSAGES=true` adds the
message tools. Over HTTP, `https://mcp.example.org/mcp?toolsets=events` narrows a single
connection. The full list is in the [tool reference](docs/tools.md).

## Connecting clients

### Local (stdio)

Claude Desktop (`claude_desktop_config.json`), Cursor (`~/.cursor/mcp.json`), and Kimi Code
(`~/.kimi-code/mcp.json`) share this format. With the key in the keychain, no secret goes in the
file.

```json
{
  "mcpServers": {
    "couchers": {
      "command": "npx",
      "args": ["-y", "couchers-mcp", "--transport", "stdio"],
      "env": { "COUCHERS_TOOLSETS": "profiles,inbox,events" }
    }
  }
}
```

If your system has no keychain, point `COUCHERS_API_KEY_FILE` at a file readable only by you
(`chmod 600`), or set `COUCHERS_API_KEY`.

VS Code (`.vscode/mcp.json`):

```json
{
  "servers": {
    "couchers": { "type": "stdio", "command": "npx", "args": ["-y", "couchers-mcp"] }
  }
}
```

Grok CLI and Claude Code:

```sh
grok mcp add couchers -- npx -y couchers-mcp
grok mcp doctor couchers

claude mcp add couchers -- npx -y couchers-mcp
```

### Remote (Streamable HTTP with OAuth 2.1)

Cloud clients need a public HTTPS URL. Deploy your own single-user instance with the
[runbook](docs/runbook.md), then add `https://mcp.example.org/mcp` as a connector. The client
discovers OAuth on its own and opens a sign-in page where you enter the **operator passphrase you
created for this server**. That passphrase is separate from your Couchers password.

| Client                   | Where to add it                                                        |
| ------------------------ | ---------------------------------------------------------------------- |
| ChatGPT                  | Enable developer mode, then create a connector with OAuth              |
| claude.ai, Claude Mobile | Settings, Connectors, Add custom connector                             |
| grok.com                 | [grok.com/connectors](https://grok.com/connectors), custom connector   |
| Grok CLI                 | `grok mcp add --transport http couchers https://mcp.example.org/mcp`   |
| Claude Code              | `claude mcp add --transport http couchers https://mcp.example.org/mcp` |
| Kimi Code                | `url` entry below, then `/mcp-config login couchers`                   |

Cursor and Kimi Code:

```json
{ "mcpServers": { "couchers": { "url": "https://mcp.example.org/mcp" } } }
```

Kimi Hosted Agents: declare the server on the agent and connect it through a vault with OAuth
Connect. Use the URL without `?toolsets=`, because Kimi rejects query strings there.

```json
{
  "mcp_servers": [{ "type": "url", "name": "couchers", "url": "https://mcp.example.org/mcp" }],
  "tools": [
    {
      "type": "mcp_toolset",
      "mcp_server_name": "couchers",
      "configs": [{ "name": "couchers_search_users", "enabled": false }]
    }
  ]
}
```

### Clients without OAuth

Set `MCP_SERVER_TOKEN` on the server to a separate random secret. It grants every enabled scope
and does not expire, so use it only when OAuth is unavailable. Never give a client your Couchers
API key.

DeepSeek Harness (`~/.dsh/cordis.patch.yml`):

```yaml
- insert:
    - id: couchers
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: couchers
        transport: streamable-http
        url: https://mcp.example.org/mcp
        headers:
          Authorization: Bearer <MCP_SERVER_TOKEN>
```

The DeepSeek consumer chat app does not accept connectors. The DeepSeek API and the standard Kimi
chat completions API offer function calling only, so they need a client-side bridge: your own
code lists the tools with an MCP client, passes them to the model as functions, and forwards the
calls. The bridge requirement for the DeepSeek API rests on community reports.

## Configuration

All settings are environment variables, documented in [`.env.example`](.env.example).

| Command                                        | Purpose                               |
| ---------------------------------------------- | ------------------------------------- |
| `couchers-mcp [--transport stdio\|http]`       | Start the server (default `stdio`)    |
| `couchers-mcp key set\|status\|delete`         | Manage the key in the OS keychain     |
| `couchers-mcp doctor`                          | Check configuration and key scope     |
| `couchers-mcp allowed-methods [--no-messages]` | Print the gRPC methods a key needs    |
| `couchers-mcp hash-passphrase`                 | Create `MCP_OPERATOR_PASSPHRASE_HASH` |

Limits are 20 calls per minute per tool, 60 Couchers calls per minute in total, and 3 at a time.
Each call fetches one page. Member search and reference listing stop after 10 pages per query.
Bulk collection of member data is not allowed.

## Development

```sh
npm ci
npm run check              # lint, typecheck, tests with coverage
npm run format
npm run test:smoke         # install and run the packed tarball
npm run test:conformance   # official MCP conformance suite and MCP Inspector
npm run test:soak          # sustained load (SOAK_SECONDS=300 for longer)
```

The default tests use a fake backend and block all non-loopback network access.

### Integration tests against Couchers

Requires Docker, Git, and Make. This checks out the pinned Couchers commit, builds its backend,
seeds test data, and issues test keys through the real admin API.

```sh
npm run integration:up
npm run test:integration
npm run integration:down
```

### Updating the Couchers API

```sh
npm run proto:sync -- --ref develop
npm run proto:gen
npm run docs:gen
npm run check
```

### Layout

`src/transports` (stdio, HTTP), `src/auth` (OAuth 2.1), `src/tools` (definitions and privacy
projections), `src/grpc` (allowlisted gateway, limits, errors), `src/security`, `src/gen`
(generated). Design notes are in [`docs/`](docs): [ADRs](docs/adr/README.md),
[threat model](docs/threat-model.md), [spec deviations](docs/spec-deviations.md),
[runbook](docs/runbook.md), [RFC draft](docs/rfc-draft.md), and
[v2 write design](docs/v2-writes-design.md).

## Release

Releases are locked by [`release-gate.json`](release-gate.json). `npm run release:gate` lists what
is missing: written maintainer approval, agreed client identification and rate limits, and a
passing [compatibility checklist](tests/compat/checklist.md). The procedure is in the
[runbook](docs/runbook.md#releasing).

## License

[MIT](LICENSE). The vendored Couchers API definitions are MIT licensed by Couchers, Inc. and
contributors ([notice](proto/LICENSE-upstream.md)).
