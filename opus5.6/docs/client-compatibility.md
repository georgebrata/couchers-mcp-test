# Client compatibility checklist

Run this only after a maintainer-approved scoped key exists. Record the date, client version, and result.

| Client           | Transport | Sign-in    | tools/list | couchers_ping | Notes                                                |
| ---------------- | --------- | ---------- | ---------- | ------------- | ---------------------------------------------------- |
| Claude Desktop   | stdio     | API key    |            |               |                                                      |
| Cursor           | stdio     | API key    |            |               |                                                      |
| Cursor           | HTTP      | OAuth DCR  |            |               | Cursor registers `cursor://` and localhost redirects |
| Claude.ai        | HTTP      | OAuth CIMD |            |               | Needs HTTPS on port 443                              |
| ChatGPT          | HTTP      | OAuth CIMD |            |               | Tools need `readOnlyHint: true`                      |
| Grok             | HTTP      | OAuth      |            |               |                                                      |
| DeepSeek Harness |           |            |            |               |                                                      |
| Kimi             |           |            |            |               |                                                      |

## Pass criteria

- The client lists the expected tools for the enabled toolsets.
- `couchers_ping` returns unread counts and no coordinates.
- With default settings, no email, phone, or message body appears.
- A forged Host or Origin is rejected on HTTP.
