# Phase 0 — Maintainer RFC & Go/No-Go release gate

A **public release of couchers-mcp may only ship after written confirmation
from Couchers.org maintainers** of an approved API-key issuance path (PDF §8).
Engineering is complete and validated against the local Docker stack and a
fake backend; the gate below is intentionally **not** signed off.

Tracked machine-readably in [`release-gate.json`](../release-gate.json) and
enforced by `scripts/check-release-gate.mjs` (runs first in the release
workflow).

## RFC to the Couchers.org maintainers (to open as a GitHub Discussion)

1. **Official API access guidance** for personal MCP/AI clients connecting to
   a member's own account (acceptable automated usage, User-Agent /
   `x-couchers-client-platform` identification).
2. **Self-service or admin-approved personal issuance** of API keys scoped to
   the 24 read-only methods in `proto/allowed-methods-v1.json`
   (`allowed_methods`), so members never share passwords or cookies.
3. **Long-term upstream OAuth 2.1 + PKCE roadmap**, so future multi-user
   hosted MCP deployments can let each member authorize their own account.

## Gate status

| Requirement                                                             | Status                                                |
| ----------------------------------------------------------------------- | ----------------------------------------------------- |
| Written maintainer confirmation of key issuance path                    | ☐ pending                                             |
| Acceptable client headers & rate-limit guidance confirmed               | ☐ pending                                             |
| Per-client compatibility matrix 100% pass (`tests/compat/checklist.md`) | ☐ automated suites pass; manual client checks pending |
| `last_active` + privacy disclosures in README/SECURITY                  | ☑ present                                             |
| Key-revocation guide in README/SECURITY                                 | ☑ present                                             |
| npm provenance + GHCR SBOM + cosign release pipeline                    | ☑ configured (gated on this document)                 |

**Decision rule:** if maintainers decline key issuance for personal MCP
clients, this project does not ship a public release (PDF §8).
