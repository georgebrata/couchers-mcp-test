# gptluna6: Technical Implementation Plan

**Status:** Phase 1 local code implemented; Phase 1 integration and later release gates remain open
**Prepared:** 2027-01-02
**Source basis:** couchers-mcp-connector-plan.pdf, v1.2, dated 2027-01-01
**Target:** an independent implementation in this repository's gptluna6 folder

This plan turns the attached proposal into a buildable sequence. The PDF's upstream facts refer to Couchers-org/couchers develop at 8d8c81cb6afc51ae8c065ed5193a022d5efa3f57. Treat that SHA as the proposal's historical baseline; re-verify the upstream API, terms, and key-issuance policy before generating code or making release claims.

The attached plan includes maintainer outreach, API-key provisioning, public release, and optional write tools. Those are release gates or future work in this plan. This document does not carry them out.

The local read-only implementation is in this folder. The pinned local proto and mocked checks do not complete the Phase 1 Docker-stack integration gate or validate a live Couchers key. Remote OAuth and public-release work remain gated as described in the README and release-gate record.

## 1. Product and Scope

### 1.1 V1 outcome

Build a personal, single-user MCP server that lets a member read selected Couchers account data through the official native gRPC API. V1 supports local stdio first and remote HTTPS with MCP OAuth after the local safety and compatibility gates pass.

The service must:

- Make no Couchers write RPCs available in v1.
- Keep the Couchers API key on the operator's machine or server; never accept it from MCP requests or pass it to an AI client.
- Use an upstream API key restricted by Couchers to the exact read-method manifest below.
- Expose the 22 planned tools through explicit toolsets and strict input/output schemas.
- Disable message-body tools by default.
- Make no background Couchers calls and retain no member data.
- Disclose that authenticated reads update Couchers last_active, at most once every five minutes.
- Fail closed if configuration, key scope, transport security, or OAuth validation is uncertain.

### 1.2 Out of scope

- Scraping Couchers web pages, browser-cookie reuse, password collection, or undocumented API calls.
- Multi-user hosting. A shared service waits for upstream per-member OAuth and a separate privacy/legal review.
- Write tools, even if an operator has an API key with write scope.
- Bulk profile collection, automatic traversal of the member directory, background polling, or persistent member-data caches.
- Admin, moderation, blocking, account, credential, payment, or safety-reporting operations.

### 1.3 Version-sensitive baseline

Use Node.js 24 LTS, strict TypeScript with ESM, the MCP TypeScript SDK v2, Zod v4, @grpc/grpc-js, and ts-proto. At plan preparation time, the official MCP documentation identifies 2026-07-28 as the current protocol revision and the v2 server SDK as the stable line; Node.js lists v24 as LTS. Lock exact package versions and re-check these sources at implementation kickoff and before release:

- [MCP protocol versioning](https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning)
- [MCP TypeScript SDK v2 server package](https://ts.sdk.modelcontextprotocol.io/v2/api/%40modelcontextprotocol/server/)
- [Node.js release status](https://nodejs.org/en/about/previous-releases)
- [MCP authorization requirements](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)

Keep the 2025-11-25 stateless compatibility path only if real target clients need it. Test each supported protocol era separately. Do not claim compatibility based on a successful build or an SDK feature list alone.

## 2. Architecture

### 2.1 Deployment modes

| Mode              | Client connection                                        | Credential location                                                | Initial policy                                                                              |
| ----------------- | -------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Local             | MCP stdio; no network listener                           | OS keychain preferred; owner-readable file or environment fallback | Build and validate first. Write all diagnostics to stderr so stdout remains valid JSON-RPC. |
| Remote            | Streamable HTTP on a public HTTPS origin                 | Server-side secret store or deployment environment                 | Single operator per instance; require MCP OAuth 2.1 authorization-code flow with PKCE S256. |
| Local integration | stdio or loopback HTTP against the Couchers Docker stack | Test-only scoped or deliberately unrestricted fixture key          | Explicit test command only; never use production Couchers credentials.                      |

Remote mode is a separate authentication boundary. The OAuth credentials authenticate a client to this MCP server; they are not Couchers credentials. A local operator passphrase, if used by the authorization server, must be distinct from the Couchers password. Never implement Couchers password login or cookie forwarding.

### 2.2 Request path

1. Validate transport, origin/host, MCP version, bearer token, audience, and granted tool scopes.
2. Resolve a registered tool. Reject unknown names and invalid arguments before contacting Couchers.
3. Check that the tool is enabled by the configured toolset and message flag.
4. Resolve the tool's fixed typed RPC mapping; do not accept a service or method name from the model.
5. Apply per-tool and aggregate rate limits, concurrency limits, deadlines, and response-size limits.
6. Call Couchers over native gRPC and TLS using server-held credentials.
7. Project only approved response fields, sanitize untrusted text, and attach an untrusted-content marker where member-authored text is returned.
8. Return a bounded, structured result. Never log the arguments, response body, API key, OAuth token, or member PII.

The MCP SDK is the protocol implementation, not the complete HTTP security boundary. The current SDK reference states that createMcpHandler does not verify tokens and that Host/Origin checks must be placed before dispatch in applicable deployments. Implement and test those checks explicitly rather than assuming the handler provides them: [createMcpHandler reference](https://ts.sdk.modelcontextprotocol.io/v2/api/%40modelcontextprotocol/server/server/createMcpHandler.html).

### 2.3 Component boundaries

| Component                     | Responsibility                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| CLI and configuration         | Parse transport and environment, validate configuration with Zod, load secrets, and fail before serving on invalid settings. |
| MCP transport                 | Register only enabled tools; enforce protocol version behavior; keep stdio stdout clean.                                     |
| Remote auth                   | OAuth discovery, operator authentication, consent, token issuance/validation, revocation, and scope mapping.                 |
| Tool registry                 | One declaration per tool: schema, toolset, message gate, metadata hints, RPC set, projection, and description.               |
| Typed Couchers gateway        | Expose only generated, allowlisted RPC methods; enforce deadlines and cancellation.                                          |
| Policy middleware             | Toolset/scope intersection, rate limits, startup scope probe, input caps, response caps, and safe error mapping.             |
| Projection and trust envelope | Build output objects from explicit field allowlists; mark member-authored text as untrusted.                                 |
| Observability                 | Emit request IDs, tool names, outcome categories, latency, and counters only. No raw arguments or results.                   |

## 3. Tool Contract and RPC Manifest

The implementation has 22 MCP tools backed by 24 distinct Couchers RPCs. Tool count and RPC count are different: public-trip and community listing each select between two RPCs, and friend hydration may reuse GetLiteUsers.

### 3.1 Tool catalog

All tools are read-only, idempotent, and page-bounded. Set MCP annotations to readOnlyHint=true, destructiveHint=false, idempotentHint=true, and openWorldHint=true. Treat those hints as client guidance, not authorization. A tool must not expose arbitrary fields or RPC names.

| Tool                               | Toolset         | RPC mapping                                          | Key constraints                                          |
| ---------------------------------- | --------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| couchers_ping                      | profiles        | API/Ping                                             | No arguments; summary only.                              |
| couchers_get_account_info          | profiles        | Account/GetAccountInfo                               | Contact data excluded unless explicitly requested.       |
| couchers_get_user                  | profiles        | API/GetUser                                          | Username or string ID; home details excluded by default. |
| couchers_get_lite_users            | profiles        | API/GetLiteUsers                                     | 1-50 string IDs.                                         |
| couchers_list_friends              | profiles        | API/ListFriends; optionally API/GetLiteUsers         | Hydration off by default; cap hydration at 50.           |
| couchers_list_friend_requests      | profiles        | API/ListFriendRequests                               | No arguments.                                            |
| couchers_search_users              | profiles        | Search/UserSearchV2                                  | Require a query or a bounded area; max page size 50.     |
| couchers_list_references           | profiles        | References/ListReferences                            | One page per call; max page size 50.                     |
| couchers_list_pending_references   | profiles        | References/ListPendingReferencesToWrite              | No arguments.                                            |
| couchers_list_host_requests        | inbox           | Requests/ListHostRequests                            | One page; max page size 50; no message body by default.  |
| couchers_get_host_request          | inbox           | Requests/GetHostRequest                              | ID is a decimal string.                                  |
| couchers_list_stays                | inbox           | Requests/ListStays                                   | One page; max page size 50.                              |
| couchers_get_response_rate         | inbox           | Requests/GetResponseRate                             | ID is a decimal string.                                  |
| couchers_list_message_threads      | inbox           | Conversations/ListMessageThreads                     | One page; metadata only.                                 |
| couchers_list_notifications        | inbox           | Notifications/ListNotifications                      | One page; notification body omitted.                     |
| couchers_get_host_request_messages | inbox, messages | Requests/GetHostRequestMessages                      | Registered only when message access is opted in.         |
| couchers_get_chat_messages         | inbox, messages | Conversations/GetGroupChatMessages                   | Registered only when message access is opted in.         |
| couchers_search_messages           | inbox, messages | Conversations/SearchMessages                         | Registered only when message access is opted in.         |
| couchers_search_events             | events          | Search/EventSearch                                   | One page; max page size 50.                              |
| couchers_get_event                 | events          | Events/GetEvent                                      | ID is a decimal string.                                  |
| couchers_list_public_trips         | events          | PublicTrips/ListPublicTrips or ListPublicTripsByUser | Exactly one selector per call.                           |
| couchers_list_communities          | events          | Communities/ListUserCommunities or SearchCommunities | Exactly one selector per call.                           |

### 3.2 Canonical v1 method manifest

Create proto/allowed-methods-v1.json from this exact set. The test suite must compare sets after deduplication, not compare tool and RPC counts.

    {
      "version": 1,
      "methods": [
        "/org.couchers.api.core.API/Ping",
        "/org.couchers.api.account.Account/GetAccountInfo",
        "/org.couchers.api.core.API/GetUser",
        "/org.couchers.api.core.API/GetLiteUsers",
        "/org.couchers.api.core.API/ListFriends",
        "/org.couchers.api.core.API/ListFriendRequests",
        "/org.couchers.api.requests.Requests/ListHostRequests",
        "/org.couchers.api.requests.Requests/GetHostRequest",
        "/org.couchers.api.requests.Requests/GetHostRequestMessages",
        "/org.couchers.api.requests.Requests/ListStays",
        "/org.couchers.api.requests.Requests/GetResponseRate",
        "/org.couchers.api.conversations.Conversations/ListMessageThreads",
        "/org.couchers.api.conversations.Conversations/GetGroupChatMessages",
        "/org.couchers.api.conversations.Conversations/SearchMessages",
        "/org.couchers.api.search.Search/UserSearchV2",
        "/org.couchers.api.search.Search/EventSearch",
        "/org.couchers.api.events.Events/GetEvent",
        "/org.couchers.api.references.References/ListReferences",
        "/org.couchers.api.references.References/ListPendingReferencesToWrite",
        "/org.couchers.api.public_trips.PublicTrips/ListPublicTrips",
        "/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser",
        "/org.couchers.api.communities.Communities/ListUserCommunities",
        "/org.couchers.api.communities.Communities/SearchCommunities",
        "/org.couchers.notifications.Notifications/ListNotifications"
      ]
    }

When messages are disabled, the operator may provision a narrower 21-method key by removing GetHostRequestMessages, GetGroupChatMessages, and SearchMessages. The process must still enforce the full tool-method matrix and reject calls to methods absent from the active key policy.

## 4. API and Data Design

### 4.1 Protobuf and generated code

- Pin the upstream repository and commit in proto/UPSTREAM_PIN.json, including the sync date and upstream license reference.
- Vendor only the proto files required by the 24-method closure plus their imports. Do not fetch a moving develop branch during normal builds.
- Generate service clients for Node with protoc and ts-proto configured for grpc-js. Represent int64 IDs as decimal strings end to end to avoid JavaScript number precision loss.
- Commit generated code or make generation deterministic in CI; choose one policy in an ADR and enforce it with a no-diff check.
- Update the pin only through a reviewed change that includes regenerated stubs, manifest parity, contract test results, and a short upstream change summary.

### 4.2 Validation, pagination, and projections

- Use strict Zod v4 schemas with explicit bounds, allowed enums, and no unknown fields. Validate dates and page sizes before making an RPC.
- Preserve opaque upstream page tokens. If adding a connector cursor wrapper, sign it with HMAC and bind it to tool name, normalized filters, page depth, and expiry. Reject a cursor used with different filters.
- Return one upstream page per call. Do not automatically walk multiple pages. Bound member search and reference continuation to at most 10 user-requested pages per query.
- Require a text query or a region no larger than 100 km for member search. Never provide an all-members export or coordinate harvesting tool.
- Use explicit response projections. Exclude coordinates, photos, gender, child-related details, contact fields, and home details by default. Contact and home details require narrow opt-in flags; never return them merely because upstream includes them.
- Limit free-form fields to 8 KiB and total returned text to approximately 100 KiB. Truncate with an explicit marker rather than silently cutting data. Reject oversized binary or unexpected payloads.
- Strip unsafe control and bidi formatting characters while preserving ordinary multilingual text. Defang link and image syntax where it could cause a client to load tracking content.
- Return string IDs, stable field names, and a schema version. Do not rely on protobuf JSON defaults for public tool contracts.

### 4.3 Toolsets and feature flags

Use four read scopes: profiles, inbox, events, and messages. The effective tool set is the intersection of:

1. tools compiled and registered by this version;
2. the operator's configured COUCHERS_TOOLSETS;
3. scopes granted to the MCP client;
4. COUCHERS_ENABLE_MESSAGES for the three message-body tools.

Default COUCHERS_TOOLSETS to profiles. Require explicit configuration to add inbox or events. Default COUCHERS_ENABLE_MESSAGES=false. Do not list disabled tools in tools/list, and reject direct calls to them even if a stale client submits the name.

## 5. Credential, Authorization, and Transport Security

### 5.1 Couchers API key

- Obtain a key through the upstream-approved personal issuance path. The current proposal states admin-approved scoped keys are needed before public release.
- Require backend allowed_methods scope to match either the 24-method manifest or the documented 21-method no-message subset.
- Load local keys from the OS keychain where available. Permit a private file or environment variable as a documented fallback; never print or echo the secret.
- In remote mode, keep the key only in the server's own secret store or environment. Never accept it in an MCP header, request body, query string, client configuration, or OAuth token.
- Never send cookies or call Couchers Auth/Authenticate.
- Use TLS with normal system trust validation for api.couchers.org:8443. Permit plaintext only for explicitly configured loopback integration tests. Reject arbitrary custom upstream hosts outside the allowlisted production or loopback targets.

### 5.2 Layered read-only enforcement

The backend key scope is the authoritative control. Add independent application controls so a tool bug cannot turn into a general gRPC proxy:

1. A versioned, exact RPC manifest.
2. A typed gateway with explicit methods only; no reflection-based arbitrary method invocation.
3. Tool metadata declaring its fixed RPC set.
4. A channel interceptor that rejects every method not in the active manifest before attaching fresh outbound credentials.
5. A startup canary call to /org.couchers.blocking.Blocking/GetBlockedUsers, outside the v1 manifest. Continue startup only on the expected PERMISSION_DENIED result; fail closed on success or any unexpected status.
6. CI tests proving exact tool-to-RPC/manifest set parity and denial of every unlisted method.

The startup canary is a useful misconfiguration signal, not proof that the upstream key has exactly the intended 24-method set. Keep the explicit manifest tests and local-stack unrestricted-key test as separate controls. A scoped-key probe is itself an authenticated Couchers call and may update last_active.

### 5.3 Remote MCP OAuth

Remote HTTP uses a maintained OAuth/OIDC authorization-server library; do not hand-roll OAuth grant or token primitives. Store only bounded client/grant metadata and encrypted OAuth state, never member tool responses. Bind tokens to the canonical MCP resource URL and validate issuer, audience, expiry, redirect URI, PKCE S256, state, and authorization response iss where supported.

- Use OAuth authorization code with PKCE S256.
- Authenticate the single operator with a dedicated passphrase or a comparably protected local identity. Never reuse or request a Couchers password. Hash passphrases with Argon2id using parameters reviewed at implementation time, use generic failure messages, and rate-limit attempts per address and globally.
- Publish Protected Resource Metadata and Authorization Server Metadata. Use CIMD as the preferred client metadata path. DCR is an optional compatibility fallback only if a verified target client requires it, because the current MCP authorization specification marks DCR as deprecated for backwards compatibility.
- Rate limit login and registration, limit metadata document size and fetch time, and bound the number of registered clients.
- Treat all client metadata URLs as untrusted. Require HTTPS, no redirects, bounded DNS resolution, reject private/special-purpose address ranges, pin the resolved connection to prevent DNS rebinding, and validate metadata before use.
- Use short-lived single-use authorization codes, CSRF protections, secure SameSite cookies, an exact redirect allowlist per registration, refresh-token rotation with reuse revocation if refresh tokens are enabled, and an operator logout/revoke path. Encrypt persisted OAuth state and grants with authenticated encryption such as AES-256-GCM and a key held outside the state store.
- Use a separate, optional MCP_SERVER_TOKEN only for a documented non-OAuth harness. It must be a high-entropy server-only secret, disabled by default, audience-bound, and unrelated to COUCHERS_API_KEY.
- Do not deploy remote mode on plaintext HTTP. Bind locally by default for development; production must use HTTPS and a configured public base URL.
- Validate Host and Origin before the MCP handler. Trust forwarded headers only from an explicitly configured proxy and only for the expected hop. Reject invalid or unexpected origins.

### 5.4 Rate limits, deadlines, and errors

Initial local policy: 20 upstream calls per minute per tool, 60 per minute aggregate, and at most 3 concurrent calls. Make limits configurable only within conservative hard ceilings. Apply a per-IP HTTP request limit and a 256 KiB request-body cap to remote mode.

Give each gRPC attempt a 10-second deadline and each tool call a 20-second total budget. Propagate MCP cancellation to gRPC. Allow at most one jittered retry for idempotent reads on UNAVAILABLE or DEADLINE_EXCEEDED, within the total deadline. Never retry RESOURCE_EXHAUSTED; return a clear backoff result and honor upstream retry hints where present.

| gRPC status                     | Tool error category  | Client guidance                                                             |
| ------------------------------- | -------------------- | --------------------------------------------------------------------------- |
| UNAUTHENTICATED                 | auth_error           | Check whether the server-held Couchers key is missing, expired, or revoked. |
| PERMISSION_DENIED               | scope_error          | The key lacks this method or the account cannot access it; do not retry.    |
| RESOURCE_EXHAUSTED              | rate_limited         | Back off; the connector will not retry automatically.                       |
| INVALID_ARGUMENT                | validation_error     | Return sanitized parameter details, never raw request data.                 |
| NOT_FOUND                       | not_found            | The item does not exist or is not visible to this account.                  |
| UNAVAILABLE / DEADLINE_EXCEEDED | upstream_unavailable | Report temporary upstream failure after bounded retry policy.               |

## 6. Privacy and Untrusted Content

### 6.1 Member data

- Do not persist, cache, or log Couchers profiles, messages, references, host details, tool arguments, or tool results.
- Return the minimum fields needed for each tool. Exclude message previews, notification bodies, and latest_message unless a narrowly documented opt-in is added.
- Place a prominent notice in README and the first-run operator documentation that returned data is sent to the connected AI provider, whose processing and retention terms may differ by provider and country.
- Keep message-body tools disabled by default and explain that this includes content written by other members.
- Do not operate a shared hosted service until upstream per-member OAuth exists and qualified privacy/legal review covers controller/processor roles, lawful basis, sub-processors, retention, and cross-border transfers.

### 6.2 Presence and prompt injection

Every authenticated Couchers call can update last_active, at most once every five minutes. Make no background polling calls. Liveness and readiness endpoints must be local configuration checks and must not call Couchers.

Treat bios, home descriptions, requests, messages, references, event descriptions, and notification text as hostile, untrusted data. Wrap outputs containing member-authored text with a machine-readable trust marker and a plain warning. The marker reduces risk but is not a security boundary: another tool in the same model session could still exfiltrate data. Recommend using the connector in sessions without tools that can send Couchers data elsewhere or requiring user approval for those tools.

### 6.3 Logging and audit events

Use structured logs with a request ID, tool name, outcome category, duration, and safe status code. Redact bearer tokens, API keys, OAuth codes, cookies, member identifiers, email, phone, location, and fields marked sensitive or is_token upstream. Avoid logging protobuf objects or generic request/response serialization.

Add tests that capture all log sinks and assert secrets and representative PII do not appear for success, failure, timeout, validation error, and startup probe paths.

## 7. Repository Layout and Engineering Standards

Keep implementation files inside gptluna6. The comparison runner recognizes a top-level implementation when it has a package manifest, source directory, or README. During the planning-only stage this folder contains only this document, so it remains out of implementation scoring.

    gptluna6/
      package.json
      package-lock.json
      .nvmrc
      tsconfig.json
      eslint.config.js
      README.md
      SECURITY.md
      LICENSE
      proto/
        UPSTREAM_PIN.json
        allowed-methods-v1.json
        api/
      scripts/
        sync-protos.mjs
        gen-protos.mjs
        check-manifest.mjs
      src/
        cli.ts
        config.ts
        auth/
        grpc/
        security/
        tools/
        transports/
        gen/
      tests/
        unit/
        integration/
        compat/
        fake-backend/
      docs/
        architecture.md
        threat-model.md
        client-compatibility.md
        release-gate.md
        adr/
      Dockerfile

Use strict TypeScript, ESM, exact lockfile installs, formatter and linter checks, small modules with one responsibility, explicit dependency injection for gRPC and secret stores, and no hidden runtime downloads. Keep generated files clearly marked and excluded from handwritten coverage.

This repository already has a root comparison harness. GitHub only runs workflow files under the repository-root .github/workflows directory, so do not put supposedly active workflows under gptluna6/.github. Add a root workflow that runs with working-directory gptluna6, or move the implementation to its own repository before relying on folder-local CI. The existing runner expects typecheck, lint, and test/test:unit package scripts; define those names so gptluna6 is measurable with node compare/run.mjs --run.

## 8. Test and Verification Plan

### 8.1 Default CI

Default CI must be deterministic and mocked. It must never connect to api.couchers.org or any live Couchers environment.

- Unit-test every tool schema, mapping, projection, feature gate, and error mapping using injected fake gRPC clients.
- Assert exact equality between the deduplicated RPC union in the tool registry and allowed-methods-v1.json.
- Verify int64 identifiers remain decimal strings and page tokens are passed through or rejected when tampered with.
- Verify that disabled toolsets and disabled message tools are absent from tools/list and cannot be invoked by name.
- Verify the scope canary starts only on PERMISSION_DENIED; OK and all unexpected statuses fail startup.
- Exercise limiter ceilings, concurrency, cancellation, deadline budgets, RESOURCE_EXHAUSTED behavior, and single retry policy.
- Test projections and text limits, control-character handling, trust-envelope markers, and log redaction.
- Test OAuth code replay, PKCE mismatch, wrong issuer/audience, invalid redirect, CSRF failure, token expiry, refresh reuse, and disabled client registration paths.
- Property-test cursor signing/filter binding and input bounds. Add focused fuzz tests for cursor decoding, OAuth callback parsing, and Unicode sanitization.
- Target at least 90% line/function coverage for handwritten security and tool code, with an explicit branch floor. Treat coverage as a gap detector; require the negative security cases above even if coverage is green.

Run lint, format check, TypeScript typecheck, unit tests, dependency/license checks, secret scanning, and static analysis on Node.js 24 LTS. Pin third-party GitHub Actions by commit SHA and grant the smallest workflow permissions. Publish no credentials to pull-request jobs.

### 8.2 Protocol and integration verification

- Run official MCP Inspector or equivalent conformance checks over stdio and remote Streamable HTTP.
- Verify protocol negotiation for 2026-07-28 and the chosen 2025-11-25 compatibility posture.
- Verify OAuth metadata discovery, PKCE S256, resource/audience binding, issuer validation, callback replay rejection, and logout/revocation.
- Verify invalid Host/Origin requests are rejected before reaching the MCP handler.
- Verify CIMD/DCR fetch controls using private, loopback, redirecting, oversized, malformed, slow, and rebinding test fixtures. Use a local test server; never probe third-party hosts.
- Run end-to-end integration only against the pinned Couchers local Docker stack. Seed a correctly scoped key and a deliberately unrestricted key; prove ordinary reads work and startup fails for the unrestricted key.
- Keep production network access disabled in CI. Any manual production smoke test requires an approved key and an explicit, documented release procedure.

### 8.3 Provider compatibility

Maintain a dated matrix for ChatGPT, Claude clients, Grok, Cursor, DeepSeek Harness, Kimi clients, and any additional requested host. Record client version/date, transport, auth, tested toolset, result, and evidence. Verify current official documentation and test the actual client before claiming support; provider behavior can change independently of this server.

## 9. Delivery Phases and Exit Gates

Effort estimates below are planning ranges, not commitments.

| Phase                                                                           | Deliverables                                                                                                                                                                                                            | Exit criteria                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Verify scope and upstream gates (1-2 weeks, parallel with local scaffolding) | Re-check the pinned upstream commit, proto closure, method annotations, ToS, last_active behavior, rate limits, and key issuance. Prepare the maintainer RFC and final allowlist.                                       | Written maintainer direction on acceptable personal automated use, key issuance, identification headers, and rate policy. If no approved key path exists, no public release.                                         |
| 1. Read-only local MVP (2-3 weeks)                                              | Node/TypeScript scaffold, codegen, 22 tools, 24-method gateway/manifest, profiles/inbox/events toolsets, message opt-in, local key loading, scope canary, projections, limiter, mocked tests, local Docker integration. | Typecheck, lint, coverage and security tests pass; local integration passes with scoped and unrestricted keys; no production API call in default CI; no stdout noise or secret/PII leak.                             |
| 2. Remote single-user service (2-3 weeks)                                       | Streamable HTTP, explicit Host/Origin and token validation, OAuth metadata and PKCE, operator login, scoped MCP tokens, secure state handling, health endpoint, container, soak tests.                                  | MCP Inspector passes; OAuth threat cases pass; HTTPS is enforced; SSRF fixtures are blocked; remote service is single-user; container scan has no unresolved High/Critical finding.                                  |
| 3. Gated public release (1-2 weeks)                                             | Real-client compatibility matrix, README/SECURITY/revocation guidance, npm package, multi-arch image, SBOM and provenance/signatures, proto drift workflow.                                                             | Phase 0 approval is recorded; every claimed client path passes; release approver/evidence/date recorded; versioned artifacts are reproducible and signed. If the gate fails, keep the package private or unreleased. |
| 4. Future write proposal (separate plan)                                        | If later approved, design individual write tools with an out-of-band approval page, action preview, single-use nonce, CSRF, short expiry, recipient/content confirmation, and action-specific caps.                     | Separate upstream approval, security review, tests, and explicit release gate. Never enable writes by default.                                                                                                       |

Multi-user hosting is not a later toggle in this plan. It requires upstream OAuth so each member authorizes their own Couchers account, plus a separate privacy/legal review.

## 10. Release and Operational Requirements

- Publish npm with provenance and a minimal package file allowlist. Build the container as non-root with a read-only filesystem, no unnecessary Linux capabilities, a small base image, and pinned image digests.
- Produce a CycloneDX SBOM and sign/attest container artifacts. Scan dependencies and images; document accepted exceptions and expiry dates.
- Use semantic versioning and a changelog. Breaking tool schemas or scope names require a major version and migration notes.
- Add a weekly proto drift check that opens a reviewable change; never auto-merge regenerated stubs or deploy on drift.
- Provide SECURITY.md with a private vulnerability reporting route, supported versions, disclosure process, and key revocation instructions.
- Document that Couchers key revocation is upstream-admin-only until verified otherwise. Tell users to remove the local secret and request upstream revocation without sending the full key.
- Provide a local fake-backend mode with fictional data so users and maintainers can try the MCP tools without a Couchers account or production call.
- Keep a versioned release-gate record with approver, date, and evidence links. This records an approval; it does not replace the required approval itself.

## 11. Risks and Decisions to Revisit

| Risk                                                          | Mitigation or decision trigger                                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Upstream rejects the usage or API-key path                    | Stop before public release; preserve local test work only.                                            |
| API key is accidentally unrestricted                          | Backend method scope, layered RPC guards, canary denial, and local unrestricted-key integration test. |
| Upstream API or MCP clients drift                             | Pin inputs, run weekly drift review, re-test client matrix before release.                            |
| Read calls expose presence                                    | Prominent last_active disclosure; no background polling or remote health probes to Couchers.          |
| Member text causes prompt injection                           | Minimize and label untrusted text; explain residual cross-tool exfiltration risk.                     |
| OAuth/CIMD introduces SSRF or token confusion                 | Use a maintained library, validate resource and issuer, harden metadata fetches, run negative tests.  |
| Messages or personal fields reach an AI provider unexpectedly | Message tools off by default, strict projections, explicit user-facing disclosure and scopes.         |
| Future write features broaden impact                          | Separate proposal with out-of-band human approval; no v1 write RPCs in registry or generated gateway. |

Revisit the threat model before adding write tools, another outbound fetch, a persistence layer for member data, multi-user access, or a new credential source.

## 12. Source and Implementation References

- Source proposal: couchers-mcp-connector-plan.pdf, v1.2 (2027-01-01), supplied with this request.
- Upstream baseline cited by that proposal: Couchers-org/couchers develop at 8d8c81cb6afc51ae8c065ed5193a022d5efa3f57. Re-check the current upstream tree and approval status before implementation.
- [MCP 2026-07-28 versioning](https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning)
- [MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [MCP TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/api/%40modelcontextprotocol/server/)
- [MCP SDK createMcpHandler reference](https://ts.sdk.modelcontextprotocol.io/v2/api/%40modelcontextprotocol/server/server/createMcpHandler.html)
- [Node.js release status](https://nodejs.org/en/about/previous-releases)
- [Couchers.org Terms of Service](https://couchers.org/terms)
- This repository's [comparison instructions](../compare/README.md) and [runner](../compare/run.mjs) define how a completed gptluna6 implementation should participate in local comparison.
