import { isIP } from 'node:net';
import * as z from 'zod/v4';

const metadataSchema = z.object({
  client_id: z.string().url(),
  client_name: z.string().optional(),
  redirect_uris: z.array(z.string().url()).min(1),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

export type ClientMetadata = z.infer<typeof metadataSchema>;

const cache = new Map<string, { expiresAt: number; metadata: ClientMetadata }>();

function isPrivateIp(hostname: string): boolean {
  const ipVersion = isIP(hostname);
  if (ipVersion === 4) {
    const parts = hostname.split('.').map((part) => Number(part));
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  }
  if (ipVersion === 6) {
    const normalized = hostname.toLowerCase();
    return (
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    );
  }
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local');
}

export function assertSafeCimdUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:') {
    throw new Error('CIMD client_id must be an https URL');
  }
  if (url.username || url.password) {
    throw new Error('CIMD URL must not include credentials');
  }
  if (isPrivateIp(url.hostname)) {
    throw new Error('CIMD URL resolves to a blocked host');
  }
  return url;
}

export async function fetchClientMetadata(clientId: string): Promise<ClientMetadata> {
  const cached = cache.get(clientId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.metadata;
  }
  const url = assertSafeCimdUrl(clientId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error('CIMD redirect missing Location');
      }
      assertSafeCimdUrl(new URL(location, url).href);
      throw new Error('CIMD redirects are not followed automatically');
    }
    if (!response.ok) {
      throw new Error(`CIMD fetch failed with HTTP ${response.status}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > 32 * 1024) {
      throw new Error('CIMD document exceeds 32 KiB');
    }
    const parsed = metadataSchema.parse(JSON.parse(buffer.toString('utf8')));
    if (parsed.client_id !== clientId) {
      throw new Error('CIMD client_id must match the document URL');
    }
    cache.set(clientId, { metadata: parsed, expiresAt: Date.now() + 5 * 60_000 });
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}
