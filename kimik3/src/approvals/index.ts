/**
 * v2 seam — out-of-band, model-inaccessible write approval (PDF §5.4).
 *
 * v1 ships no write tools and this module is intentionally not wired into any
 * transport. When v2 lands, every write tool must:
 *   1. require COUCHERS_ENABLE_WRITES=true,
 *   2. require the write RPC in the key's backend allowed_methods scope, and
 *   3. create a short-lived PendingAction here and return only a single-use
 *      HTTPS approval URL bound to the operator's authenticated OAuth session,
 *      executing the upstream write RPC solely after a human approves on the
 *      server-hosted page (CSRF-protected, X-Frame-Options: DENY).
 *
 * MCP elicitation is deliberately not used: client support is inconsistent and
 * in-band prompts can be influenced by injected content.
 */

export interface PendingActionPreview {
  /** Human-readable summary shown on the approval page (recipient, dates, full text). */
  readonly summary: string;
  /** The exact upstream RPC that would execute on approval. */
  readonly method: string;
}

export interface PendingAction {
  readonly nonce: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly preview: PendingActionPreview;
}

export const PENDING_ACTION_TTL_MS = 5 * 60_000;

/** Placeholder for the v2 approval store; unused in the v1 read-only build. */
export class PendingActionStore {
  readonly #actions = new Map<string, PendingAction>();

  create(action: PendingAction): string {
    this.#actions.set(action.nonce, action);
    return action.nonce;
  }

  take(nonce: string, now: number = Date.now()): PendingAction | undefined {
    const action = this.#actions.get(nonce);
    this.#actions.delete(nonce);
    if (!action || action.expiresAt <= now) return undefined;
    return action;
  }
}
