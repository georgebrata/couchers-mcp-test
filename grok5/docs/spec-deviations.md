# Deviations from the v1.2 specification

Where the specification and the pinned Couchers commit
[`8d8c81cb`](https://github.com/Couchers-org/couchers/tree/8d8c81cb6afc51ae8c065ed5193a022d5efa3f57)
disagree, the implementation follows upstream.

## Upstream API behavior

| Area                   | Specification                      | Upstream behavior and implementation                                                                                                                                         |
| ---------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User search location   | `search_in_*`                      | `UserSearchV2` rejects `search_in_area` and `search_in_community_id`. The tool takes `area` (center and radius) and sends its bounding box as `search_in_rectangle`.         |
| Stays                  | Upcoming and past stays            | `ListStays` returns accepted or confirmed stays that have not ended, and requires `role`. Past stays are available through `couchers_list_host_requests`.                    |
| Host request direction | `only_sent`, `only_received`       | Upstream maps these to the surfing and hosting roles and ignores `only_archived` when either is set. Exposed as `role`; combining it with `archived` is rejected.            |
| Host request status    | `REJECTED`                         | The upstream value is `DECLINED`, exposed as `declined`.                                                                                                                     |
| Response rate          | Rate and median time               | Upstream returns a bucket plus 33rd and 66th percentile times. There is no median.                                                                                           |
| Communities            | `page_token` on both calls         | `SearchCommunities` needs at least 3 characters and has no pagination. `ListUserCommunities.user_id` is a `uint32`; omitting it means the current user.                      |
| Public trips           | `include_past` generally           | `include_past` exists only on the by-user call. The embedded full `User` is reduced to a summary. A disabled feature flag returns `UNAVAILABLE`, and the error hint says so. |
| Page limits            | 50 everywhere                      | Public trips and communities are capped at 25 upstream. Several RPCs default to 100, so an explicit size is always sent.                                                     |
| Event organizers       | Organizer IDs                      | `GetEvent` has `creator_user_id`, the owner, and `organizer_count`. The organizer list is a separate RPC outside the allowlist.                                              |
| Notifications          | Paginated notifications            | `chat/message` and `host_request/message` carry raw message text, and security topics can carry phone numbers. Content follows a per-topic allowlist.                        |
| Jailed accounts        | `PERMISSION_DENIED`                | Jailed accounts get `UNAUTHENTICATED` on allowed methods, so the `auth_error` hint mentions it.                                                                              |
| Backend errors         | Sanitized field details            | Errors are localized text without codes. Text is forwarded only for `INVALID_ARGUMENT` and `FAILED_PRECONDITION`.                                                            |
| Message search         | Own messages                       | Covers direct and group chats only.                                                                                                                                          |
| Key issuance           | Admin mints keys                   | `Admin.CreateApiKey` returns nothing and emails the key. The integration seeder reads issued keys from the database.                                                         |
| Client header          | `x-couchers-client-platform`       | Only known platform values are recorded. The connector identifies itself with `User-Agent: couchers-mcp/<version>`.                                                          |
| Local stack            | `docker-compose.local-backend.yml` | That file runs everything except the backend. The suite uses `app/docker-compose.yml` after `make protos` in `app/backend`.                                                  |

## Interface

- **Parameter names.** `page_token` and `last_message_id` become `cursor`; `number` becomes
  `page_size`; `reference_type_filter` becomes `types`; `status_in` becomes `status`;
  `only_archived` becomes `archived`; `hosting_status_filter` becomes `hosting_status`;
  `search_in_*` becomes `area` or `community_id`.
- **Cursors.** Upstream tokens are wrapped with an HMAC bound to the tool, the filters, and the
  page depth, because malformed tokens often cause `INTERNAL` errors upstream. At the 10-page cap,
  `page.limit_reached` is set.
- **Pagination.** `couchers_list_friends` is paginated locally. `page.has_more` replaces `no_more`.
- **Timestamps.** `joined`, `last_active`, and reference dates are marked inexact upstream and are
  returned as dates.
- **Omitted fields.** `kid_details` is omitted because it describes children.
- **Errors.** `failed_precondition`, `cancelled`, and `internal_error` are added. Errors travel as
  JSON text with `isError: true`, since `structuredContent` must match the output schema.
- **Envelope.** `_security` also reports `truncated` and `truncated_fields`.
- **Rate limiting.** `RESOURCE_EXHAUSTED` opens a cooldown with exponential backoff and jitter
  instead of retrying, which satisfies both sections 5.3 and 6.4.

## Protocol, runtime, and layout

- MCP 2026-07-28 opens with `server/discover`; `initialize` is used only by legacy clients. The
  server emits the RFC 9207 `iss` parameter and the client validates it.
- The baseline is Node 24 LTS because Node 22 reaches end of life in April 2027.
- `buf` and `scripts/gen-protos.mjs` replace `protoc` and `scripts/gen-protos.sh`.
- `src/grpc/client.ts` is split into `channel.ts`, `gateway.ts`, `methods.ts`, and `retry.ts`.
  There is no `src/approvals/` because v2 writes are design only.
- Workflows live in the repository root as `.github/workflows/grok5-*.yml`.
- `COUCHERS_ENABLE_WRITES=true` stops startup instead of being ignored.
