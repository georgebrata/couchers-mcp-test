import { isLoopbackHost } from '../config.js';
import { TokenBucket } from '../grpc/rate-limiter.js';
import { sanitizeLine, truncateBytes } from '../security/sanitize.js';
import { parseSafeUrl } from './safe-fetch.js';

export class ClientMetadataError extends Error {
  override readonly name = 'ClientMetadataError';
}

const GRANTS = ['authorization_code', 'refresh_token'];

/** Metadata that is irrelevant to this server or would trigger extra outbound fetches. */
const DROPPED = [
  'scope',
  'sector_identifier_uri',
  'logo_uri',
  'client_uri',
  'policy_uri',
  'tos_uri',
  'contacts',
  'default_max_age',
  'default_acr_values',
  'require_auth_time',
  'initiate_login_uri',
  'subject_type',
  'software_statement',
];

export type RedirectKind = 'https' | 'loopback';

export function classifyRedirect(raw: unknown): RedirectKind | undefined {
  if (typeof raw !== 'string' || raw.length > 2048 || raw.includes('#')) return undefined;
  const url = URL.parse(raw);
  if (!url || url.username || url.password) return undefined;
  const loopback = isLoopbackHost(url.hostname);
  if (url.protocol === 'http:') return loopback ? 'loopback' : undefined;
  if (url.protocol === 'https:') return loopback ? undefined : 'https';
  return undefined;
}

export const isCimdClientId = (id: string): boolean => /^https:\/\//i.test(id);

/**
 * Brings real-world MCP client metadata in line with this server's profile.
 * Mutates `metadata` in place, as oidc-provider's validation hook expects.
 */
export function normalizeClientMetadata(metadata: Record<string, unknown>): void {
  const uris = metadata.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
    throw new ClientMetadataError('redirect_uris must contain between 1 and 10 entries');
  }
  const kinds = uris.map(classifyRedirect);
  if (kinds.includes(undefined)) {
    throw new ClientMetadataError('redirect_uris must use https or loopback http');
  }
  // "native" enables the port-agnostic loopback matching of RFC 8252.
  metadata.application_type = kinds.includes('loopback') ? 'native' : 'web';
  metadata.response_modes = ['query'];

  const grants = Array.isArray(metadata.grant_types) ? (metadata.grant_types as unknown[]) : [];
  if (grants.length > 0 && !grants.includes('authorization_code')) {
    throw new ClientMetadataError('grant_types must include authorization_code');
  }
  // Many MCP clients omit refresh_token from their metadata yet expect refresh tokens.
  metadata.grant_types = [...GRANTS];
  const types = Array.isArray(metadata.response_types)
    ? (metadata.response_types as unknown[])
    : [];
  if (types.length > 0 && !types.includes('code')) {
    throw new ClientMetadataError('response_types must include code');
  }
  metadata.response_types = ['code'];

  for (const key of DROPPED) Reflect.deleteProperty(metadata, key);
  metadata.id_token_signed_response_alg = 'ES256';
  if (typeof metadata.client_name === 'string') {
    const name = truncateBytes(sanitizeLine(metadata.client_name), 100).text;
    if (name) metadata.client_name = name;
    else delete metadata.client_name;
  }
}

export interface CimdPolicy {
  allowFetch(clientId: string): boolean;
  allowClient(clientId: string): boolean;
}

export function createCimdPolicy(options: {
  allowedHosts: readonly string[];
  ownHost: string;
  fetchesPerMinute?: number;
  now?: () => number;
}): CimdPolicy {
  const bucket = new TokenBucket(options.fetchesPerMinute ?? 30, options.now ?? Date.now);
  const allowClient = (clientId: string): boolean => {
    let host: string;
    try {
      host = parseSafeUrl(clientId).hostname.toLowerCase();
    } catch {
      return false;
    }
    if (clientId.length > 512 || host === options.ownHost) return false;
    return options.allowedHosts.length === 0 || options.allowedHosts.includes(host);
  };
  return {
    allowClient,
    allowFetch: (clientId) => allowClient(clientId) && bucket.tryTake(),
  };
}
