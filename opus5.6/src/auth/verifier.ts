import {
  OAuthError,
  OAuthErrorCode,
  type AuthInfo,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';
import type { Provider } from 'oidc-provider';
import type { Logger } from '../logger.js';
import { SCOPES } from '../tools/toolsets.js';

export interface VerifierOptions {
  readonly provider: Provider;
  readonly resource: string;
  readonly staticToken: string | undefined;
  readonly couchersKey: string;
  readonly logger: Logger;
}

export const createTokenVerifier = (options: VerifierOptions): OAuthTokenVerifier => ({
  verifyAccessToken: async (token: string): Promise<AuthInfo> => {
    if (token === options.couchersKey) {
      options.logger.warn({ event: 'couchers_key_used_as_bearer' });
      throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid token');
    }
    if (options.staticToken !== undefined && token === options.staticToken) {
      return {
        token,
        clientId: 'static-token',
        scopes: [SCOPES.profiles, SCOPES.inbox, SCOPES.events],
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
        resource: new URL(options.resource),
      };
    }
    const accessToken = await options.provider.AccessToken.find(token);
    if (accessToken === undefined || accessToken.isExpired) {
      throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid token');
    }
    const scopes = (accessToken.scope ?? '').split(' ').filter((scope) => scope.length > 0);
    return {
      token,
      clientId: accessToken.clientId ?? 'unknown',
      scopes,
      expiresAt: accessToken.exp ?? Math.floor(Date.now() / 1000) + 60,
      resource: new URL(options.resource),
    };
  },
});
