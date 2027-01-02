# RFC: Read-only API access for personal AI assistants

> Draft for a GitHub Discussion on Couchers-org/couchers. Not yet submitted.

## Summary

We built couchers-mcp, an open-source (MIT) connector that lets a member use their own Couchers
account from an AI assistant through the Model Context Protocol. It uses the public gRPC API and
a method-scoped API key. We would like your guidance before releasing it, and we will not publish
it without your approval.

## Motivation

Members already copy profiles and messages into AI chat tools by hand. A purpose-built connector
can do this with less data, clear limits, and identifiable traffic. The notice served by your API
proxy invites people interested in API access to get in touch, which is what this is.

## What the connector does

- 22 read-only tools over 24 `AUTH_LEVEL_SECURE` methods, listed below.
- Runs on the member's own computer or on a server they operate for themselves. There is no
  shared hosting.
- Talks native gRPC to `api.couchers.org:8443`. No scraping, no passwords, no cookies.

## Safeguards

| Concern          | Measure                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unwanted writes  | Keys are limited to read methods. The connector enforces the same list in three places and refuses to start with an unrestricted key.                      |
| Load             | 20 calls per minute per tool, 60 per minute overall, 3 concurrent. One retry for transient errors, none after `RESOURCE_EXHAUSTED`. No background polling. |
| Scraping         | One page per call, at most 50 results. Member search requires a query or an area of at most 100 km and stops after 10 pages.                               |
| Member privacy   | Coordinates, photos, gender, and details about children are dropped. Private messages are off by default. Nothing is stored.                               |
| Presence         | Users are told that calls update `last_active`.                                                                                                            |
| Prompt injection | Results are marked untrusted and users are warned about other connected tools.                                                                             |

## Requests

### 1. Guidance on acceptable use

Is personal, read-only use through an AI assistant acceptable under the terms of service? Are
there methods, fields, or uses you want excluded? In particular we would value your view on
member search and on sending other members' content to AI providers.

### 2. A path to API keys

`Admin.CreateApiKey` already supports scoped keys. We propose starting with admin-approved
personal keys that carry exactly the methods below, or the 21-method subset without message
content, and a lifetime shorter than 365 days.

Later, these would help members and reduce your workload:

- Self-service listing and revocation of one's own keys.
- Self-service creation of keys from a fixed read-only preset.
- Rejecting an empty `allowed_methods` list unless unrestricted access is requested explicitly.
  Today an empty list silently grants full access.
- A way for a key to learn its own `allowed_methods` and expiry.

### 3. Client identification

The connector sends `User-Agent: couchers-mcp/<version>`. `x-couchers-client-platform` accepts
only `web_desktop`, `web_mobile`, `app_ios`, and `app_android`. Would you like a dedicated value
or another header so this traffic can be measured and limited separately?

### 4. Rate limits

Are the limits above acceptable? Would you prefer lower ceilings for `UserSearchV2` and
`ListReferences`?

### 5. Longer term: OAuth 2.1

An OAuth 2.1 authorization server with PKCE and read scopes would remove the need to hand out
long-lived keys. We are happy to contribute. Hosting for multiple users would wait for that and
for a legal review.

## Smaller suggestions

- Machine-readable error reasons alongside localized messages.
- `INVALID_ARGUMENT` instead of `INTERNAL` for malformed page tokens.
- An option to omit `latest_message` from list responses.
- Notice before `ListHostRequests` is removed in favor of `ListMessageThreads`.
- Whether calls made with API keys should update `last_active`.

## Out of scope for now

Write access. Any future write tools would need your separate agreement, per-action human
approval outside the model's control, and daily caps well below your warning thresholds.

## Decision requested

Please tell us whether you approve, approve with changes, or decline. We are also open to moving
the connector under Couchers-org if you prefer.

## Appendix: requested methods

```text
/org.couchers.api.core.API/Ping
/org.couchers.api.account.Account/GetAccountInfo
/org.couchers.api.core.API/GetUser
/org.couchers.api.core.API/GetLiteUsers
/org.couchers.api.core.API/ListFriends
/org.couchers.api.core.API/ListFriendRequests
/org.couchers.api.requests.Requests/ListHostRequests
/org.couchers.api.requests.Requests/GetHostRequest
/org.couchers.api.requests.Requests/GetHostRequestMessages
/org.couchers.api.requests.Requests/ListStays
/org.couchers.api.requests.Requests/GetResponseRate
/org.couchers.api.conversations.Conversations/ListMessageThreads
/org.couchers.api.conversations.Conversations/GetGroupChatMessages
/org.couchers.api.conversations.Conversations/SearchMessages
/org.couchers.api.search.Search/UserSearchV2
/org.couchers.api.search.Search/EventSearch
/org.couchers.api.events.Events/GetEvent
/org.couchers.api.references.References/ListReferences
/org.couchers.api.references.References/ListPendingReferencesToWrite
/org.couchers.api.public_trips.PublicTrips/ListPublicTrips
/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser
/org.couchers.api.communities.Communities/ListUserCommunities
/org.couchers.api.communities.Communities/SearchCommunities
/org.couchers.notifications.Notifications/ListNotifications
```
