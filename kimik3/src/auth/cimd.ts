/**
 * Client ID Metadata Document (CIMD) policy (PDF §4.4): decides which
 * https-url client_ids the authorization server will fetch and accept, and
 * validates the fetched metadata before it is trusted.
 */

export class ClientMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClientMetadataError';
  }
}

export interface CimdPolicy {
  /** May the server fetch this client_id URL at all? */
  allowFetch(clientId: string): boolean;
  /** Is the fetched client acceptable after metadata validation? */
  allowClient(clientId: string): boolean;
}

export interface CimdPolicyOptions {
  /** When non-empty, only these hostnames may host metadata documents. */
  readonly allowedHosts: readonly string[];
  /** The authorization server's own hostname (metadata must not point back at us). */
  readonly ownHost: string;
}

export function createCimdPolicy(options: CimdPolicyOptions): CimdPolicy {
  const check = (clientId: string): boolean => {
    const url = URL.parse(clientId);
    if (!url || url.protocol !== 'https:') return false;
    if (url.username || url.password || url.hash) return false;
    if (url.hostname === options.ownHost) return false;
    if (options.allowedHosts.length > 0 && !options.allowedHosts.includes(url.hostname)) {
      return false;
    }
    return true;
  };
  return { allowFetch: check, allowClient: check };
}

/** CIMD client_ids are https URLs; registered clients use plain identifiers. */
export function isCimdClientId(clientId: string): boolean {
  return clientId.startsWith('https://');
}

/** Classifies a redirect URI for the consent screen's risk display. */
export function classifyRedirect(uri: string): 'loopback' | 'https' | 'other' {
  const url = URL.parse(uri);
  if (!url) return 'other';
  if (url.protocol === 'https:') return 'https';
  if (
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)
  ) {
    return 'loopback';
  }
  return 'other';
}

/** Minimal structural validation of a fetched client metadata document. */
export function normalizeClientMetadata(metadata: unknown): void {
  if (metadata === null || typeof metadata !== 'object') {
    throw new ClientMetadataError('client metadata must be a JSON object');
  }
  const doc = metadata as Record<string, unknown>;
  // client_id is only URL-shaped for CIMD clients; DCR ids are opaque strings.
  if (doc['client_id'] !== undefined) {
    if (typeof doc['client_id'] !== 'string' || doc['client_id'].length === 0) {
      throw new ClientMetadataError('client_id must be a non-empty string');
    }
    if (doc['client_id'].startsWith('http://')) {
      throw new ClientMetadataError('client_id URLs must use https');
    }
  }
  const redirects = doc['redirect_uris'];
  if (!Array.isArray(redirects) || redirects.length === 0) {
    throw new ClientMetadataError('redirect_uris must be a non-empty array');
  }
  for (const uri of redirects) {
    const parsed = URL.parse(String(uri));
    const loopbackHttp =
      parsed?.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname);
    if (!parsed || (parsed.protocol !== 'https:' && !loopbackHttp)) {
      throw new ClientMetadataError(
        `redirect_uri must be https (or loopback http): ${String(uri)}`,
      );
    }
  }
  if (doc['client_name'] !== undefined && typeof doc['client_name'] !== 'string') {
    throw new ClientMetadataError('client_name must be a string');
  }
}
