# Implementation comparison

Generated: 2027-01-01T17:34:58.920Z
Checks executed: no

| Implementation | Language | Handwritten LOC | Tests | Tool coverage | Line coverage | Reliability |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| grok4.7 | typescript/javascript | 3111 | 13 | 22/22 | 93.82% | 5/5 |

## Per-implementation details

### grok4.7

- Path: `grok4.7`
- Language: typescript/javascript
- Handwritten source LOC: 3111 (45 files)
- Generated source LOC: 58531
- Test LOC: 1319 across 13 files
- Runtime / dev dependencies: 10 / 14
- MCP tools detected: couchers_ping, couchers_get_account_info, couchers_get_user, couchers_get_lite_users, couchers_list_friends, couchers_list_friend_requests, couchers_search_users, couchers_list_references, couchers_list_pending_references, couchers_list_host_requests, couchers_get_host_request, couchers_list_stays, couchers_get_response_rate, couchers_list_message_threads, couchers_list_notifications, couchers_get_host_request_messages, couchers_get_chat_messages, couchers_search_messages, couchers_search_events, couchers_get_event, couchers_list_public_trips, couchers_list_communities
- Transports: stdio=true, http=true
- OAuth 2.1: true
- gRPC: true
- Allowlist: true
- Scope probe: true
- Coverage source: lcov.info
- Reliability checks: {"tests_exist":true,"tests_pass_or_coverage":true,"static_quality":true,"security_controls":true,"operability":true}

## Reliability rubric

- 1 point: Automated tests are present
- 1 point: Tests pass when executed, or recorded coverage is at least 80%
- 1 point: Typecheck, lint, or equivalent static checks are configured
- 1 point: Least-privilege and secret-handling controls are present
- 1 point: README, security notes, and CI or container packaging exist
