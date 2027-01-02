# Privacy & member data protection

Using couchers-mcp transmits **other people's personal data** — member
profiles, bios, home descriptions, references, and (if enabled) private
messages — to whichever AI provider your MCP client connects to (OpenAI,
Anthropic, xAI, DeepSeek, Moonshot/Kimi, …). Those providers may process or
retain data **outside the EU/EEA**. This creates GDPR-relevant risks beyond
technical security, and it is the reason for the defaults below.

## What leaves your machine

| Data                                                  | Default                                                  | Control                                                   |
| ----------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------- |
| Your own account metadata (username, timezone, flags) | Sent to your AI provider on tool calls                   | —                                                         |
| Email & phone number                                  | **Redacted**                                             | Only with `include_contact=true` per call                 |
| Other members' profiles (minimal fields)              | Sent on lookup/search tools                              | No home section unless `include_home=true`                |
| Home addresses, precise coordinates, avatar URLs      | **Never sent** (projected out)                           | —                                                         |
| Private message bodies                                | **Disabled**                                             | Only with `COUCHERS_ENABLE_MESSAGES=true` at server start |
| `last_active` visibility                              | Every authenticated call may bump it (≤1/5 min upstream) | Avoid background polling                                  |

## Controls implemented

- **Data minimization by default**: projections return the smallest useful
  field set; verbose or sensitive fields require narrow per-call flags.
- **Opt-in message content**: the three message-body tools are not even
  registered unless the operator opts in, and the README requires an explicit
  notice that contents will be sent to the configured AI provider.
- **Toolset scoping**: `COUCHERS_TOOLSETS` (or per-request `?toolsets=`, or
  OAuth scopes) keeps unrelated private inbox data out of a session entirely
  (e.g. `events`-only when browsing events).
- **Zero persistence**: no database, no disk cache of member data; OAuth
  grants (if persistence is enabled) are encrypted at rest with
  `COUCHERS_AUTH_STATE_KEY`.
- **Untrusted-data framing**: every payload carries
  `_security.content_trust: untrusted_third_party_member_data` with an
  explicit warning, reducing (not eliminating) the chance an assistant treats
  member text as instructions or forwards it to other tools.

## Your responsibilities

- **Personal self-hosted use** is your responsibility under the Couchers.org
  [Terms of Service](https://couchers.org/terms).
- **Hosting for others makes you a data controller/processor** for third-party
  EU/global personal data. Do not operate a multi-user hosted instance without
  qualified legal/GDPR advice (privacy policy, lawful basis, sub-processor
  disclosures, cross-border transfer mechanisms) — and note multi-user mode is
  additionally gated on upstream Couchers OAuth 2.1 support.
- Tell your AI provider's data-processing terms the same story you tell
  yourself: message content you opt into **will** leave the EEA if your
  provider processes it there.
