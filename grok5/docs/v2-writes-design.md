# v2 write tools: design

Status: design only. v1 contains no write code, and `COUCHERS_ENABLE_WRITES=true` stops startup.
Implementation requires separate agreement from the Couchers maintainers.

## Goal

Let an assistant prepare a small set of actions that the member then approves one by one. The
model can propose an action. It can never execute one.

## Proposed tools

| Tool                                 | gRPC method                       | Shown on the approval page                             |
| ------------------------------------ | --------------------------------- | ------------------------------------------------------ |
| `couchers_create_host_request`       | `Requests/CreateHostRequest`      | Host name and username, dates, full text               |
| `couchers_respond_host_request`      | `Requests/RespondHostRequest`     | Other member, dates, current and new status, full text |
| `couchers_send_host_request_message` | `Requests/SendHostRequestMessage` | Other member, dates, full text                         |
| `couchers_send_direct_message`       | `Conversations/SendDirectMessage` | Recipient name and username, full text                 |
| `couchers_send_group_chat_message`   | `Conversations/SendMessage`       | Chat title, member count and names, full text          |
| `couchers_set_event_attendance`      | `Events/SetEventAttendance`       | Event title, time, new attendance                      |

Allowed target statuses are `accepted`, `declined`, `confirmed`, and `cancelled`. Names and event
titles on the approval page are fetched by the server, never taken from model input.

Permanently excluded: account deletion, password and email changes, blocking, reporting,
admin, editor and moderation methods, and any form of bulk messaging.

## Three gates

A write tool is registered only when all three hold.

1. **Operator opt-in.** `COUCHERS_ENABLE_WRITES=true`, plus a `couchers:write` OAuth scope that is
   unchecked by default on the consent page. The static bearer token never carries this scope.
2. **Key permission.** The API key's `allowed_methods` includes that write method. Couchers offers
   no way to inspect a key today, so the operator declares the enabled methods in
   `COUCHERS_WRITE_METHODS`. A `PERMISSION_DENIED` response disables the tool until restart. Write
   keys should be separate from read keys and short-lived.
3. **Human approval.** Every call creates a pending action and executes only after approval on a
   page served by couchers-mcp.

MCP elicitation is not used. Client support is uneven, and an in-band prompt shares a channel
with the content that may be attacking it.

## Approval flow

```mermaid
sequenceDiagram
  participant M as Model via MCP client
  participant S as couchers-mcp
  participant H as Member in browser
  participant C as Couchers
  M->>S: write tool call
  S->>C: read context (recipient, request, event)
  S-->>M: pending, approval_url, expires_at
  H->>S: open /approve/<nonce>
  S-->>H: exact action preview
  H->>S: approve with passphrase
  S->>C: execute once
  M->>S: couchers_get_action_status
  S-->>M: executed | rejected | expired | failed | unknown
```

### Pending action

Stored in memory only:

```text
id, nonce_hash, grant_id, client_id, method, canonical_payload, payload_hash,
context_snapshot, created_at, expires_at, state
```

- The nonce is 256 random bits; only its hash is stored.
- Lifetime is 5 minutes. At most 3 actions are pending at once.
- `payload_hash` is SHA-256 over the method and the canonical JSON payload. The payload is
  immutable. Changing anything requires a new action.
- States move one way: `pending` to `executing` to `executed`, `failed`, or `unknown`; or
  `pending` to `rejected` or `expired`.

### Binding and single use

- The action is bound to the OAuth grant that created it. Revoking the grant cancels it.
- The approval form carries the payload hash and a CSRF token. The server recomputes the hash
  before executing.
- The transition from `pending` to `executing` is atomic, so double submission executes once.
- Opening the URL with GET never changes state, which makes link previews harmless.

### Re-authentication

Approving always requires the operator passphrase again, even inside a signed-in browser session.
This is what keeps the page out of reach of an agent that can drive the member's browser. The
same throttling as sign-in applies. A passkey with user verification is a possible upgrade.

### Approval page

Server-rendered and escaped, with no scripts, `frame-ancestors 'none'`, `X-Frame-Options: DENY`,
and `Referrer-Policy: same-origin`. The full text is shown exactly as it will be sent. Text
containing control, bidirectional, or invisible characters is rejected at proposal time so that
what is shown equals what is sent. Links and contact details in the text are highlighted.

### Execution

- Before executing, the server re-reads the context. If the request status, dates, or chat
  membership changed, the action fails and must be proposed again.
- The channel interceptor admits a write method only with a one-shot permit tied to the approved
  payload hash.
- Writes are never retried. A timeout yields `unknown` and tells the member to check Couchers.
- Upstream reports invalid status transitions as `PERMISSION_DENIED`, so transitions are validated
  locally first.

## Validation

Mirror upstream rules to fail early: host request text of at least 250 characters, arrival today
or later and within a year, departure after arrival, and no overlapping duplicate to the same host
within 3 hours. Identical text proposed for several recipients in one day is refused.

## Daily caps

Counted over a rolling 24 hours, including actions the member made elsewhere when the read API
shows them.

| Action                             | Couchers warning / hard limit | v2 cap |
| ---------------------------------- | ----------------------------- | ------ |
| New host requests                  | 20 / 80                       | 5      |
| New direct chats                   | 15 / 150                      | 5      |
| Messages in existing conversations | none                          | 30     |
| Responses to host requests         | none                          | 20     |
| Event attendance changes           | none                          | 10     |

Counters hold only timestamps and action types and survive restarts. Proposals are also limited
to 10 per hour to prevent approval fatigue.

## stdio mode

The same page is served on a loopback port with a random port number. The operator passphrase is
required here too, so enabling writes in stdio mode also requires `MCP_OPERATOR_PASSPHRASE_HASH`.

## Auditing

Log action ID, method, client kind, and outcome. Never log payloads or nonces.

## Before implementation

- Written agreement from Couchers maintainers.
- Updated threat model and an independent review of the approval flow.
- Tests proving that no write reaches the wire without an approved, matching, unexpired action.
