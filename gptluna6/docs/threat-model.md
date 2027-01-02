# Threat model

## Assets

- Couchers API key and authenticated account access
- Profile, inbox, event, reference, and optional message data
- Tool arguments, page tokens, process logs, and the MCP session
- Availability and upstream account presence state

## Trust boundaries

1. The AI client can submit malformed or adversarial tool arguments.
2. Couchers response text is untrusted member-controlled content and may contain prompt injection or tracking links.
3. The gRPC channel crosses the operator host boundary to Couchers.
4. The operating system, Node runtime, dependency tree, keychain, and client configuration are trusted local components.

## Threats and controls

| Threat                                   | Control                                                                                                             | Residual risk                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Caller attempts arbitrary RPC or write   | Strict input objects, fixed tool-method mapping, manifest check in gateway and channel, no write method descriptors | A compromised dependency or upstream key scope can exceed application policy; upstream scoped keys remain essential. |
| Key reaches the model or logs            | Server-only environment/file/keychain loading, no secret tool argument, metadata replacement, log field allowlist   | The host process and its administrators can access the secret.                                                       |
| Search becomes a directory export        | Text or bounded 100 km area required, 50-result page cap, ten-page continuation cap, no background paging           | A user can still make repeated deliberate searches.                                                                  |
| Contact/home details appear unexpectedly | Narrow output projection and explicit contact/home flags                                                            | Explicit opt-in can still send sensitive data to the connected AI provider.                                          |
| Member text causes prompt injection      | Sanitization, text limits, machine-readable untrusted marker and operator warning                                   | The marker is advisory; another tool in the same model session could exfiltrate data.                                |
| API key has wider scope                  | Startup denied-method canary and exact local method guards                                                          | The canary is one negative check, not a complete upstream authorization proof.                                       |
| Excessive upstream load or retries       | Per-tool and aggregate rate limits, concurrency cap, deadlines, one retry for transient read failures               | Multiple connector processes using the same account have independent local counters.                                 |
| Presence is exposed through polling      | No background Couchers calls and explicit `last_active` notice                                                      | Every successful authenticated read may update visible presence.                                                     |
| Stale or drifting protobuf contract      | Pinned source commit, vendored proto closure, deterministic generation check                                        | Local tests cannot prove the live service still matches this historical pin.                                         |

## Out of scope for this phase

Remote HTTP auth, OAuth code flow, CIMD/DCR metadata fetches, proxy trust, persistent OAuth state, and shared hosting are absent. The process has no network listener. Add a new threat model and SSRF/token-confusion tests before implementing any remote authorization or outbound client-metadata fetch.

## Security testing

Unit tests cover fixed method-set parity, disabled message registration, signed cursor binding, input rejection, sanitization, output marking, retry and rate-limit behavior, and the stdio MCP surface. A gated integration test accepts only a hardcoded loopback target and requires an explicit local-test flag. No test in the default suite opens a connection to Couchers.
