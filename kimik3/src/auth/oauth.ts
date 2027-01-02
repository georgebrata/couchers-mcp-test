import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  buildOAuthProtectedResourceMetadata,
  getOAuthProtectedResourceMetadataUrl,
  type OAuthMetadata,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';
import {
  errors,
  interactionPolicy,
  Provider,
  type ClientAuthMethod,
  type Configuration,
  type JWK,
} from 'oidc-provider';
import { type HttpConfig } from '../config.js';
import { errorFields, type Logger } from '../observability/logger.js';
import { accessFromScopes, scopesFor, type Access } from '../tools/toolsets.js';
import { clientIp, sendJson } from '../transports/http-util.js';
import { createCimdPolicy, normalizeClientMetadata, type ClientMetadataError } from './cimd.js';
import { createInteractionHandler, INTERACTION_PREFIX, OPERATOR_ID } from './interaction.js';
import {
  createPassphraseVerifier,
  hashPassphrase,
  LoginGuard,
  WindowLimiter,
} from './passphrase.js';
import { createSafeFetch, SsrfError, type FetchLike } from './safe-fetch.js';
import { AuthStore } from './store.js';
import { createVerifier } from './verifier.js';
import { pageHeaders, renderError } from './views.js';

export const ACCESS_TOKEN_TTL = 15 * 60;
export const GRANT_TTL = 30 * 86_400;

const ROUTES = {
  authorization: '/oauth/authorize',
  token: '/oauth/token',
  registration: '/oauth/register',
  revocation: '/oauth/revoke',
  jwks: '/oauth/jwks',
};
const AUTH_METHODS: ClientAuthMethod[] = [
  'none',
  'client_secret_basic',
  'client_secret_post',
  'private_key_jwt',
];
const SIGNING_ALGS = ['RS256', 'PS256', 'ES256', 'EdDSA'] as const;

export interface AuthServer {
  readonly resource: string;
  readonly resourceMetadataUrl: string;
  readonly verifier: OAuthTokenVerifier;
  /** Handles the request when it belongs to the authorization server. */
  handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
  close(): void;
}

export interface AuthOverrides {
  fetch?: FetchLike;
  store?: AuthStore;
  guard?: LoginGuard;
}

/** Accepts the canonical resource, tolerating a trailing slash and toolsets query. */
export function isSameResource(candidate: string, resource: string): boolean {
  const url = URL.parse(candidate);
  const expected = new URL(resource);
  if (url?.origin !== expected.origin || url.username || url.password || url.hash) {
    return false;
  }
  if (url.pathname.replace(/\/$/, '') !== expected.pathname) return false;
  return [...url.searchParams.keys()].every((k) => k === 'toolsets');
}

/** Keeps the requested scopes this server offers, falling back to all enabled scopes. */
export function resolveScopes(
  requested: string | undefined,
  available: readonly string[],
): string[] {
  const wanted = (requested ?? '').split(' ');
  const picked = scopesFor(accessFromScopes(available.filter((s) => wanted.includes(s))));
  return picked.length > 0 ? picked : [...available];
}

function signingKey(): JWK {
  // Required by oidc-provider. Tokens are opaque, so this key never signs them.
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { ...(privateKey.export({ format: 'jwk' }) as JWK), alg: 'ES256', use: 'sig', kid: 'k1' };
}

function consentPolicy() {
  const policy = interactionPolicy.base();
  policy.remove('consent');
  policy.add(
    new interactionPolicy.Prompt(
      { name: 'consent', requestable: true },
      new interactionPolicy.Check(
        'consent_required',
        'Operator consent is required for every authorization',
        (ctx) => !ctx.oidc.result?.consent?.grantId,
      ),
    ),
  );
  return policy;
}

function operatorHash(config: HttpConfig): string {
  if (config.operatorPassphraseHash) return config.operatorPassphraseHash;
  const passphrase = config.operatorPassphrase?.reveal();
  if (!passphrase) {
    throw new Error(
      'HTTP transport requires MCP_OPERATOR_PASSPHRASE or MCP_OPERATOR_PASSPHRASE_HASH ' +
        'so the operator can sign in to the OAuth consent page.',
    );
  }
  return hashPassphrase(passphrase);
}

export function createAuthServer(
  config: HttpConfig,
  access: Access,
  logger: Logger,
  overrides: AuthOverrides = {},
): AuthServer {
  const issuer = config.publicUrl;
  const issuerUrl = new URL(issuer);
  const secure = issuerUrl.protocol === 'https:';
  const resource = `${issuer}/mcp`;
  const scopes = scopesFor(access);

  const store =
    overrides.store ??
    new AuthStore(
      config.authStateDir && config.authStateKey
        ? { persistence: { dir: config.authStateDir, key: config.authStateKey } }
        : {},
    );
  const guard = overrides.guard ?? new LoginGuard(createPassphraseVerifier(operatorHash(config)));
  const outbound = overrides.fetch ?? createSafeFetch();
  const cimd = createCimdPolicy({
    allowedHosts: config.cimdAllowedHosts,
    ownHost: issuerUrl.hostname,
  });
  const cookie = { httpOnly: true, sameSite: 'lax' as const, secure };

  const configuration: Configuration = {
    adapter: store.adapter,
    jwks: { keys: [signingKey()] },
    enabledJWA: { idTokenSigningAlgValues: ['ES256'], clientAuthSigningAlgValues: SIGNING_ALGS },
    cookies: {
      keys: [randomBytes(32).toString('base64url')],
      names: { session: 'cmcp_session', interaction: 'cmcp_interaction', resume: 'cmcp_resume' },
      long: cookie,
      short: cookie,
    },
    routes: ROUTES,
    responseTypes: ['code'],
    scopes: [],
    claims: { openid: ['sub'] },
    clientAuthMethods: AUTH_METHODS,
    pkce: { required: () => true },
    allowOmittingSingleRegisteredRedirectUri: false,
    issueRefreshToken: (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    expiresWithSession: () => false,
    rotateRefreshToken: true,
    revokeGrantPolicy: () => true,
    loadExistingGrant: (ctx) => {
      const id = ctx.oidc.result?.consent?.grantId;
      return id ? ctx.oidc.provider.Grant.find(id) : undefined;
    },
    findAccount: (_ctx, sub) =>
      sub === OPERATOR_ID ? { accountId: sub, claims: () => ({ sub }) } : undefined,
    clientBasedCORS: (_ctx, origin) => {
      const host = URL.parse(origin)?.hostname;
      return host !== undefined && config.allowedOrigins.includes(host);
    },
    ttl: {
      AccessToken: ACCESS_TOKEN_TTL,
      AuthorizationCode: 60,
      Grant: GRANT_TTL,
      Interaction: 600,
      Session: 1800,
      IdToken: 600,
      // Rotated refresh tokens never outlive the original grant.
      RefreshToken: (ctx) => {
        const exp = ctx.oidc.entities.Grant?.exp;
        return exp ? Math.max(1, exp - Math.floor(Date.now() / 1000)) : GRANT_TTL;
      },
    },
    extraClientMetadata: {
      properties: ['couchers_profile'],
      validator: (_ctx, _key, _value, metadata) => {
        try {
          normalizeClientMetadata(metadata);
        } catch (error) {
          throw new errors.InvalidClientMetadata((error as ClientMetadataError).message);
        }
      },
    },
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      try {
        return await outbound(url, init);
      } catch (error) {
        logger.warn('oauth.fetch_failed', {
          reason: error instanceof SsrfError ? error.message : 'network',
        });
        throw error;
      }
    },
    interactions: {
      policy: consentPolicy(),
      url: (_ctx, interaction) => `${INTERACTION_PREFIX}${interaction.uid}`,
    },
    renderError: (ctx, out) => {
      for (const [k, v] of Object.entries(pageHeaders())) ctx.set(k, v);
      ctx.body = renderError(
        'Authorization failed',
        `${out.error}${out.error_description ? `: ${out.error_description}` : ''}`,
      );
    },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      dPoP: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      revocation: {
        enabled: true,
        allowedPolicy: (_ctx, client, token) => token.clientId === client.clientId,
      },
      registration: { enabled: config.enableDcr, issueRegistrationAccessToken: false },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03',
        allowFetch: (_ctx, id) => cimd.allowFetch(id),
        allowClient: (_ctx, client) => cimd.allowClient(client.clientId),
        cacheDuration: { min: 300, max: 86_400 },
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: (_ctx, _client, oneOf) => oneOf?.[0] ?? resource,
        useGrantedResource: () => true,
        getResourceServerInfo: (ctx, indicator) => {
          if (!isSameResource(indicator, resource)) {
            throw new errors.InvalidTarget('Unknown resource');
          }
          const params = ctx.oidc.params;
          if (ctx.oidc.route === 'authorization' && params) {
            if (Array.isArray(params['resource'])) {
              throw new errors.InvalidTarget('Only one resource may be requested');
            }
            const requested = typeof params['scope'] === 'string' ? params['scope'] : undefined;
            params['scope'] = resolveScopes(requested, scopes).join(' ');
          }
          return {
            scope: scopes.join(' '),
            audience: resource,
            accessTokenTTL: ACCESS_TOKEN_TTL,
            accessTokenFormat: 'opaque',
          };
        },
      },
    },
  };

  const provider = new Provider(issuer, configuration);
  // Forwarding headers are pinned to the configured public origin below.
  provider.proxy = true;
  provider.on('server_error', (_ctx, error) => {
    logger.error('oauth.server_error', errorFields(error));
  });
  provider.on('authorization.error', (_ctx, error) => {
    logger.info('oauth.authorization_error', { reason: error.error });
  });
  provider.on('grant.error', (_ctx, error) => {
    logger.info('oauth.grant_error', { reason: error.error });
  });

  const callback = provider.callback();
  const interaction = createInteractionHandler({
    provider,
    publicUrl: issuer,
    trustProxy: config.trustProxy,
    guard,
    logger,
  });

  const metadata: OAuthMetadata = {
    issuer,
    authorization_endpoint: `${issuer}${ROUTES.authorization}`,
    token_endpoint: `${issuer}${ROUTES.token}`,
    revocation_endpoint: `${issuer}${ROUTES.revocation}`,
    jwks_uri: `${issuer}${ROUTES.jwks}`,
    ...(config.enableDcr ? { registration_endpoint: `${issuer}${ROUTES.registration}` } : {}),
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: AUTH_METHODS,
    token_endpoint_auth_signing_alg_values_supported: [...SIGNING_ALGS],
    revocation_endpoint_auth_methods_supported: AUTH_METHODS,
    scopes_supported: scopes,
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
  const resourceUrl = new URL(resource);
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(resourceUrl);
  const resourceMetadata = {
    ...buildOAuthProtectedResourceMetadata({
      oauthMetadata: metadata,
      resourceServerUrl: resourceUrl,
      scopesSupported: scopes,
      resourceName: 'couchers-mcp',
    }),
    bearer_methods_supported: ['header'],
  };
  const documents = new Map<string, unknown>([
    ['/.well-known/oauth-authorization-server', metadata],
    ['/.well-known/oauth-protected-resource', resourceMetadata],
    [new URL(resourceMetadataUrl).pathname, resourceMetadata],
  ]);

  const registrationLimit = new WindowLimiter(10, 3_600_000);
  const globalRegistrationLimit = new WindowLimiter(50, 3_600_000);
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'mcp-protocol-version, content-type',
  };

  const pinOrigin = (req: IncomingMessage) => {
    req.headers.host = issuerUrl.host;
    req.headers['x-forwarded-host'] = issuerUrl.host;
    req.headers['x-forwarded-proto'] = issuerUrl.protocol.slice(0, -1);
  };

  return {
    resource,
    resourceMetadataUrl,
    verifier: createVerifier({
      resource,
      accountId: OPERATOR_ID,
      findToken: (t) => provider.AccessToken.find(t),
      grantExists: async (id) => (await provider.Grant.find(id)) !== undefined,
      staticToken: config.staticToken,
      staticScopes: scopes,
    }),
    async handle(req, res, url) {
      const doc = documents.get(url.pathname);
      if (doc) {
        if (req.method === 'OPTIONS') res.writeHead(204, cors).end();
        else if (req.method === 'GET' || req.method === 'HEAD') sendJson(res, 200, doc, cors);
        else sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'GET, HEAD, OPTIONS' });
        return true;
      }
      if (!url.pathname.startsWith('/oauth/')) return false;

      if (url.pathname.startsWith(INTERACTION_PREFIX)) {
        pinOrigin(req);
        await interaction(req, res, url.pathname.slice(INTERACTION_PREFIX.length));
        return true;
      }
      if (url.pathname === ROUTES.registration && req.method === 'POST' && config.enableDcr) {
        if (
          !registrationLimit.take(clientIp(req, config.trustProxy)) ||
          !globalRegistrationLimit.take('*')
        ) {
          sendJson(res, 429, { error: 'too_many_requests' }, { 'retry-after': '3600' });
          return true;
        }
      }
      if (Number(req.headers['content-length'] ?? 0) > 16 * 1024) {
        sendJson(res, 413, { error: 'invalid_request' }, { connection: 'close' });
        return true;
      }
      pinOrigin(req);
      await callback(req, res);
      return true;
    },
    close: () => {
      store.flush();
    },
  };
}
