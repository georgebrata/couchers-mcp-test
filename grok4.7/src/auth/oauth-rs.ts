import {
  getOAuthProtectedResourceMetadataUrl,
  OAuthError,
  OAuthErrorCode,
  requireBearerAuth,
  type AuthInfo,
} from '@modelcontextprotocol/server';
import type { AppConfig } from '../config.js';
import { verifyAccessToken } from './oauth-as.js';

export function createResourceGate(config: AppConfig): (request: Request) => Promise<AuthInfo | Response> {
  const mcpUrl = new URL(`${config.publicUrl}/mcp`);
  return requireBearerAuth({
    expectedResource: mcpUrl,
    requiredScopes: ['mcp'],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
    verifier: {
      async verifyAccessToken(token: string): Promise<AuthInfo> {
        try {
          const verified = await verifyAccessToken(token, config);
          return {
            token,
            clientId: verified.clientId,
            scopes: verified.scopes,
            expiresAt: verified.expiresAt,
            resource: verified.resource,
          };
        } catch {
          throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid access token');
        }
      },
    },
  });
}
