import { generateKeyPairSync } from 'node:crypto';
import Provider, { errors, type Configuration } from 'oidc-provider';
import type { AppConfig } from '../config.js';
import { SCOPES } from '../tools/toolsets.js';
import type { OauthStore } from './store.js';

export interface ProviderBundle {
  readonly provider: Provider;
  readonly issuer: string;
  readonly resource: string;
  readonly origin: string;
}

const metadataFetches = new Map<string, number[]>();

const allowMetadataFetch = (clientId: string): boolean => {
  const now = Date.now();
  const recent = (metadataFetches.get(clientId) ?? []).filter((stamp) => now - stamp < 60_000);
  if (recent.length >= 10) {
    return false;
  }
  recent.push(now);
  metadataFetches.set(clientId, recent);
  return true;
};

const loadOrCreateJwks = (store: OauthStore): { keys: Record<string, unknown>[] } => {
  const existing = store.getMeta('jwks');
  if (existing !== undefined) {
    return JSON.parse(existing) as { keys: Record<string, unknown>[] };
  }
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = privateKey.export({ format: 'jwk' }) as Record<string, unknown>;
  jwk['kid'] = 'couchers-mcp';
  jwk['use'] = 'sig';
  jwk['alg'] = 'RS256';
  const jwks = { keys: [jwk] };
  store.setMeta('jwks', JSON.stringify(jwks));
  return jwks;
};

export const advertisedScopes = (enableMessages: boolean): string[] => {
  const scopes = [SCOPES.profiles, SCOPES.inbox, SCOPES.events, 'offline_access'];
  if (enableMessages) {
    scopes.push(SCOPES.messages);
  }
  return scopes;
};

export const createProvider = (config: AppConfig, store: OauthStore): ProviderBundle => {
  if (config.publicUrl === undefined) {
    throw new Error('COUCHERS_PUBLIC_URL is required for HTTP mode');
  }
  const publicUrl = new URL(config.publicUrl);
  const loopback = publicUrl.hostname === 'localhost' || publicUrl.hostname === '127.0.0.1';
  if (publicUrl.protocol !== 'https:' && !loopback) {
    throw new Error('COUCHERS_PUBLIC_URL must be HTTPS unless it is loopback');
  }
  const issuer = publicUrl.origin;
  const resource = `${issuer}/mcp`;
  const scopes = advertisedScopes(config.enableMessages);

  const configuration: Configuration = {
    adapter: store.adapterFactory(),
    jwks: loadOrCreateJwks(store),
    scopes,
    clientDefaults: {
      application_type: 'native',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    responseTypes: ['code'],
    pkce: { required: () => true },
    rotateRefreshToken: true,
    issueRefreshToken: () => true,
    ttl: {
      AccessToken: 15 * 60,
      RefreshToken: 30 * 24 * 60 * 60,
      Grant: 90 * 24 * 60 * 60,
      AuthorizationCode: 60,
      Session: 90 * 24 * 60 * 60,
      Interaction: 60 * 60,
    },
    routes: {
      authorization: '/oauth/auth',
      token: '/oauth/token',
      registration: '/oauth/reg',
      jwks: '/oauth/jwks',
      revocation: '/oauth/revoke',
    },
    cookies: {
      keys: [store.getMeta('cookie-key') ?? createCookieKey(store)],
    },
    findAccount: (_ctx, id) =>
      Promise.resolve({
        accountId: id,
        claims: () => Promise.resolve({ sub: id }),
      }),
    interactions: {
      url: (_ctx, interaction) => `/interaction/${interaction.uid}`,
    },
    features: {
      devInteractions: { enabled: false },
      revocation: { enabled: true },
      registration: {
        enabled: config.oauthDcr,
        initialAccessToken: false,
      },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03',
        allowFetch: (_ctx, clientId) => allowMetadataFetch(clientId),
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => resource,
        getResourceServerInfo: (_ctx, resourceIndicator) => {
          if (resourceIndicator !== resource && resourceIndicator !== issuer) {
            throw new errors.InvalidTarget();
          }
          return {
            scope: scopes.join(' '),
            audience: resource,
            accessTokenTTL: 15 * 60,
            accessTokenFormat: 'opaque',
          };
        },
      },
    },
  };

  const provider = new Provider(issuer, configuration);
  provider.proxy = true;
  return { provider, issuer, resource, origin: issuer };
};

const createCookieKey = (store: OauthStore): string => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  }) as string;
  store.setMeta('cookie-key', key.slice(0, 64));
  return key.slice(0, 64);
};
