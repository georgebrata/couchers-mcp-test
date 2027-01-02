# Operations runbook

## Deploying with Docker Compose

You need a host with Docker and Compose v2.24 or later, a DNS name pointing at it, and inbound
ports 80 and 443. The container needs outbound access to `api.couchers.org:8443` and to port 443
on the hosts that publish client metadata.

```sh
cd deploy
docker build -t couchers-mcp:local ..

# Store the Couchers key. The container runs as UID 65532.
mkdir -m 700 secrets
(umask 077 && cat > secrets/couchers_api_key)   # paste the key, then Ctrl-D
sudo chown 65532:65532 secrets/couchers_api_key

# Create the operator passphrase hash.
docker run --rm -it couchers-mcp:local hash-passphrase
```

Create `deploy/.env` with mode 600. Keep the single quotes so Compose does not expand `$`:

```sh
MCP_DOMAIN=mcp.example.org
MCP_OPERATOR_PASSPHRASE_HASH='$argon2id$v=19$m=65536,t=3,p=1$...'
COUCHERS_TOOLSETS=profiles,inbox,events
```

```sh
docker compose up -d
docker compose logs couchers-mcp      # expect scope_probe.passed and http.listening
curl -i https://mcp.example.org/.well-known/oauth-protected-resource/mcp
```

Run exactly one replica. Rate limits and OAuth state live in the process.

### Hardening

- Limit clients with `MCP_CIMD_ALLOWED_HOSTS=claude.ai,chatgpt.com` and `MCP_ENABLE_DCR=false`.
  For a client that needs a fixed ID, add it to `MCP_STATIC_CLIENTS`.
- To keep connections across restarts, uncomment `MCP_AUTH_STATE_DIR` in `compose.yaml` and set
  `MCP_AUTH_STATE_KEY` to the output of `openssl rand -hex 32`.
- Leave `MCP_SERVER_TOKEN` unset unless a client cannot use OAuth.

### Other reverse proxies

Forward the original `Host` header, append the client address to `X-Forwarded-For`, disable
response buffering, and do not log query strings. Set `MCP_PUBLIC_URL` to the public origin and
`MCP_TRUST_PROXY=true`, and keep port 8787 unreachable from outside.

## Health and observability

- `/healthz` reports that the process is up. `/readyz` returns 503 while draining. Neither calls
  Couchers.
- Logs are JSON on stderr. Find a failure with the `request_id` from the tool error. Set
  `COUCHERS_LOG_LEVEL=debug` to see each gRPC call and its status.
- OpenTelemetry spans (`couchers.tool`, `couchers.rpc`) and counters (`couchers.tool.calls`,
  `couchers.rpc.calls`) are emitted once an SDK is registered in the same process, for example
  through `NODE_OPTIONS=--import=<your setup module>`.
- `SIGTERM` drains in-flight requests for up to 10 seconds.

| Event                                            | Meaning                                              |
| ------------------------------------------------ | ---------------------------------------------------- |
| `tool.failed`                                    | A tool returned an error; see `category`.            |
| `tool.output_invalid`                            | A projection produced invalid output. This is a bug. |
| `oauth.login_failed`                             | Wrong passphrase or throttling.                      |
| `oauth.granted`, `oauth.denied`                  | Outcome of a consent decision.                       |
| `oauth.fetch_failed`                             | Client metadata could not be fetched or was blocked. |
| `oauth.authorization_error`, `oauth.grant_error` | OAuth protocol errors.                               |

## Troubleshooting

| Symptom                                       | Cause and action                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `unrestricted or excessive access` at startup | Replace the key with a scoped one and request revocation of the old key.                                      |
| `Couchers rejected the API key` at startup    | The key is wrong, expired, or revoked.                                                                        |
| `could not reach Couchers` at startup         | Check egress to port 8443. If `COUCHERS_TLS_PIN_ISRG=true`, the certificate chain may have changed.           |
| `auth_error` while running                    | The key was revoked, or the account needs attention on couchers.org, such as accepting new terms.             |
| `scope_error`                                 | The key lacks that method. Compare it with `couchers-mcp allowed-methods`.                                    |
| `rate_limited`                                | Wait for `retry_after_seconds`. Frequent occurrences suggest an agent loop.                                   |
| `upstream_unavailable` only for public trips  | The feature is probably disabled for the account.                                                             |
| `Couchers no longer supports this operation`  | Upstream removed an RPC. Update the connector.                                                                |
| HTTP 403                                      | The `Host` header does not match `MCP_PUBLIC_URL`, or a browser origin is missing from `MCP_ALLOWED_ORIGINS`. |
| HTTP 429                                      | More than `MCP_HTTP_RATE_LIMIT` requests per minute, or too many registrations.                               |
| Clients must sign in after every restart      | Enable `MCP_AUTH_STATE_DIR`.                                                                                  |
| `Cannot decrypt the OAuth state`              | Restore `MCP_AUTH_STATE_KEY` or delete `auth-state.enc`.                                                      |
| Locked out of sign-in                         | Wait 15 minutes or restart the server.                                                                        |
| `No Couchers API key found`                   | The keychain is unavailable to the client process. Use `COUCHERS_API_KEY_FILE`.                               |

## Routine operations

- **Rotate the Couchers key:** obtain a new key, replace the secret, restart, confirm with a tool
  call, then request revocation of the old key.
- **Disconnect all clients:** restart the server. With persistence, stop it, delete
  `auth-state.enc` (or the `auth-state` volume), and start again. Changing the passphrase alone
  does not end existing grants.
- **Rotate the static token:** replace `MCP_SERVER_TOKEN` and restart.
- **Upgrade:** pull the new version, rebuild or pull the image, and run `docker compose up -d`.
  Verify a published image with
  `cosign verify ghcr.io/<owner>/couchers-mcp@<digest> --certificate-identity-regexp '^https://github.com/<owner>/<repo>/.github/workflows/grok5-release.yml@' --certificate-oidc-issuer https://token.actions.githubusercontent.com`.

## Incident response

1. Stop the service.
2. If the Couchers key may be exposed, request revocation as described in
   [SECURITY.md](../SECURITY.md).
3. Discard OAuth state, change the passphrase, and replace `MCP_SERVER_TOKEN` and
   `MCP_AUTH_STATE_KEY`.
4. Preserve logs. `oauth.granted` and `tool.completed` show what was accessed and when.
5. Review account activity on couchers.org.

## Upstream API drift

The `grok5-proto-drift` workflow compares the vendored protos with upstream `develop` and opens a
pull request. Pull requests labelled `breaking` need code changes. Before merging, run the
integration workflow on that branch. If the integration seeder breaks, adapt
`tests/integration/seed.py` to the new backend. Set `PROTO_DRIFT_TOKEN` so that CI runs on these
pull requests.

## Releasing

1. Obtain written approval from Couchers maintainers using the [RFC draft](rfc-draft.md).
2. Complete the [compatibility checklist](../tests/compat/checklist.md).
3. Fill in `release-gate.json` and confirm that `npm run release:gate` passes. If the agreed
   limits or headers differ from the implementation, change the code first.
4. One-time setup: create the `grok5-release` GitHub environment with required reviewers and a
   `grok5-v*` tag rule, and register `grok5-release.yml` with that environment as a trusted
   publisher on npm.
5. Remove `"private": true`, set the version, merge to the default branch, and push the tag
   `grok5-v<version>`.
6. Approve the deployment. The workflow publishes to npm with provenance, then pushes a signed
   multi-arch image with an SBOM and attestations.
7. After the first release, enable the schedule in `grok5-proto-drift.yml`.
