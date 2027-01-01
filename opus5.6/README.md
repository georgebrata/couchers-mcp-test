# couchers-mcp

Read-only [Model Context Protocol](https://modelcontextprotocol.io) connector for [Couchers.org](https://couchers.org). It exposes 22 tools over local stdio and remote HTTP. It cannot send messages, change a profile, or accept a request.

## What it talks to

The server calls Couchers over gRPC with a scoped API key. The key stays inside this process. Clients never see it.

Every authenticated Couchers call can update `last_active`, at most once every five minutes. On stdio the key is checked on the first tool call, not at launch, so opening an AI app does not mark you active. HTTP checks the key at startup. Set `COUCHERS_KEY_CHECK=startup` to restore a launch check.

User searches are logged by Couchers.

When a tool returns member-authored text, that text is sent to your AI provider. Message bodies stay hidden unless you set `COUCHERS_ENABLE_MESSAGES=true`.

## Requirements

- Node.js 24
- A Couchers API key limited to the methods in `proto/allowed-methods-v1.json`

An unrestricted key is refused. Ask a Couchers admin for a key that lists exactly those methods.

## Local setup

```bash
cd opus5.6
nvm use
npm ci
npm run build
```

Store the key in the OS keychain:

```bash
node dist/cli.js key set
```

Or set `COUCHERS_API_KEY` / `COUCHERS_API_KEY_FILE`.

Check the key and a ping:

```bash
node dist/cli.js doctor
```

### Claude Desktop / Cursor / other stdio clients

```json
{
  "mcpServers": {
    "couchers": {
      "command": "node",
      "args": ["/absolute/path/to/opus5.6/dist/cli.js"],
      "env": {
        "COUCHERS_API_KEY": "your-64-character-hex-key"
      }
    }
  }
}
```

If the client leaves a `${...}` placeholder unexpanded, the server refuses to start and says so.

### Remote HTTP

```bash
node dist/cli.js hash-password
export COUCHERS_PUBLIC_URL=https://mcp.example.org
export COUCHERS_OPERATOR_PASSWORD_HASH='the hash from the previous command'
export COUCHERS_API_KEY=your-64-character-hex-key
node dist/cli.js --transport http
```

The HTTP port defaults to 3737, not 8787, because Cursor listens on 8787 for its OAuth callback.

Clients that cannot do OAuth can send `MCP_SERVER_TOKEN` (at least 32 characters). That token never grants message text and must not equal the Couchers key.

See `deploy/` for a Caddy example. Claude connects on port 443.

## Tools

Profiles: `couchers_ping`, `couchers_get_account_info`, `couchers_get_user`, `couchers_get_lite_users`, `couchers_list_friends`, `couchers_list_friend_requests`, `couchers_search_users`, `couchers_list_references`, `couchers_list_pending_references`.

Inbox: `couchers_list_host_requests`, `couchers_get_host_request`, `couchers_list_stays`, `couchers_get_response_rate`, `couchers_list_message_threads`, `couchers_list_notifications`.

Messages, only when enabled: `couchers_get_host_request_messages`, `couchers_get_chat_messages`, `couchers_search_messages`.

Events: `couchers_search_events`, `couchers_get_event`, `couchers_list_public_trips`, `couchers_list_communities`.

Coordinates are never returned. Your email and phone need `include_contact`. Extra profile fields need `include_details`. My Home text needs `include_home`.

## Development

```bash
npm run check
npm run test:unit
npm run build
```

Default tests use a fake Couchers server and never contact production.
