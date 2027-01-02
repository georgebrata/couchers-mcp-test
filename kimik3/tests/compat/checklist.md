# Per-client compatibility checklist (release gate)

Mandatory before tagging `1.0.0` (PDF §7.2). Each row must pass against a
deployment backed by a 24-method scoped API key. Automated evidence lives in
`tests/e2e/` (stdio, HTTP, OAuth) and `tests/compat/out/` (conformance runs).

| Client                                | Transport & auth                                                   | Required pass checks                                                                                    | Status                                                    |
| ------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| ChatGPT (chatgpt.com, Developer Mode) | Remote HTTPS (443) + OAuth 2.1/PKCE/CIMD                           | 401 PRM discovery → OAuth sign-in → tools/list (toolset-scoped) → `couchers_ping` + search call succeed | ☐ manual                                                  |
| claude.ai & Claude Mobile             | Remote HTTPS (443) + OAuth 2.1/PKCE/CIMD                           | Cloud-egress connect → OAuth sign-in → tools/list → read call + error mapping                           | ☐ manual                                                  |
| Claude Desktop                        | Local stdio (`npx`) & Remote HTTPS + OAuth 2.1                     | Clean startup (zero stdout pollution), keychain key load, scope probe passes, read calls succeed        | ☑ automated (`tests/e2e/stdio.test.ts`) / ☐ manual remote |
| Grok (grok.com & Grok CLI)            | grok.com: Remote HTTPS + OAuth 2.1; CLI: stdio + HTTP              | Connector registration by URL, tool invocation, `grok mcp doctor` healthy                               | ☐ manual                                                  |
| Cursor                                | Local stdio & Remote HTTPS + OAuth 2.1                             | Toolset filtering (profiles/inbox/events), structured error display, pagination cursor handling         | ☑ automated (unit + e2e) / ☐ manual                       |
| DeepSeek Harness                      | Remote HTTPS (`@deepseek-ai/dsh-mcp-client`, bearer fallback)      | Tool discovery and read invocation; document client-side bridge requirement for DeepSeek API users      | ☑ automated (static-bearer e2e) / ☐ manual                |
| Kimi Code CLI & Hosted Agents         | CLI: stdio & Remote HTTP + OAuth; Hosted Agents: `mcp_servers` URL | `~/.kimi-code/mcp.json` connect + OAuth; Hosted Agents `mcp_toolset` compatibility                      | ☐ manual                                                  |

## Protocol conformance (automated)

`npm run test:conformance` runs the official MCP conformance scenarios for
`2026-07-28` and `2025-11-25` against a live server; results land in
`tests/compat/out/`. Both eras must pass before release.
