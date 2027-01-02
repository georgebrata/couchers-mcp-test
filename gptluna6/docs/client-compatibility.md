# MCP client compatibility

No external host compatibility is claimed yet. Local tests verify this server's MCP SDK v2 surface through an in-process Streamable HTTP transport and the protocol revision pinned by the test client.

| Client                    | Version/date                        | Transport/auth                       | Toolset  | Status                 | Evidence                 |
| ------------------------- | ----------------------------------- | ------------------------------------ | -------- | ---------------------- | ------------------------ |
| Local MCP SDK test client | pinned package versions, 2027-01-02 | in-process Streamable HTTP, no OAuth | profiles | Passed in unit test    | `tests/unit/mcp.test.ts` |
| ChatGPT                   | not tested                          | remote OAuth not implemented         | —        | Not supported/verified | —                        |
| Claude                    | not tested                          | remote OAuth not implemented         | —        | Not supported/verified | —                        |
| Grok                      | not tested                          | remote OAuth not implemented         | —        | Not supported/verified | —                        |
| Cursor                    | not tested                          | remote OAuth not implemented         | —        | Not supported/verified | —                        |
| DeepSeek Harness          | not tested                          | remote OAuth not implemented         | —        | Not supported/verified | —                        |
| Kimi                      | not tested                          | remote OAuth not implemented         | —        | Not supported/verified | —                        |

Update this table only after testing the actual named client and recording the date, client version, transport, authorization flow, enabled scopes, result, and evidence. A successful build or an in-process test does not establish compatibility with a hosted provider.
