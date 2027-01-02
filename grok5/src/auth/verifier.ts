import {
  OAuthError,
  OAuthErrorCode,
  type AuthInfo,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';
import type { Secret } from '../security/redaction.js';

export interface StoredToken {
  clientId?: string | undefined;
  accountId?: string | undefined;
  aud?: string | string[] | undefined;
  scope?: string | undefined;
  exp?: number | undefined;
  grantId?: string | undefined;
}

export interface VerifierOptions {
  resource: string;
  accountId: string;
  findToken(token: string): Promise<StoredToken | undefined>;
  grantExists(grantId: string): Promise<boolean>;
  staticToken?: Secret | undefined;
  staticScopes: readonly string[];
  now?: () => number;
}

const invalid = () => new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid or expired token');

/** Accepts only tokens issued by this server, or the separate opt-in static token. */
export function createVerifier(o: VerifierOptions): OAuthTokenVerifier {
  const now = o.now ?? Date.now;
  const resource = new URL(o.resource);
  return {
    async verifyAccessToken(token): Promise<AuthInfo> {
      if (o.staticToken?.equals(token)) {
        return {
          token: '',
          clientId: 'static-token',
          scopes: [...o.staticScopes],
          // The SDK requires an expiry; the static token is re-checked on every request.
          expiresAt: Math.floor(now() / 1000) + 300,
          resource,
        };
      }
      if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) throw invalid();
      const stored = await o.findToken(token);
      if (
        !stored?.clientId ||
        stored.accountId !== o.accountId ||
        stored.aud !== o.resource ||
        stored.exp === undefined ||
        !stored.grantId ||
        !(await o.grantExists(stored.grantId))
      ) {
        throw invalid();
      }
      return {
        // Handlers never need the raw token.
        token: '',
        clientId: stored.clientId,
        scopes: (stored.scope ?? '').split(' ').filter(Boolean),
        expiresAt: stored.exp,
        resource,
      };
    },
  };
}
