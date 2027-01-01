# Per-client compatibility checklist

Execute this matrix only after the Phase 0 maintainer Go/No-Go gate passes.

- ChatGPT: remote HTTPS + OAuth 2.1 / PKCE / CIMD
- claude.ai and Claude Mobile: remote HTTPS + OAuth 2.1
- Claude Desktop: local stdio and remote OAuth
- Grok: grok.com remote OAuth and Grok CLI stdio/HTTP
- Cursor: local stdio and remote OAuth
- DeepSeek Harness: remote HTTPS with optional static bearer fallback
- Kimi Code CLI and Hosted Agents: stdio/HTTP OAuth and mcp_servers URL
