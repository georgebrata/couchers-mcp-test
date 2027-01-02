import { lookup } from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

export class SsrfError extends Error {
  override readonly name = 'SsrfError';
}

const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
];

// Special-purpose ranges inside the 2000::/3 global unicast block.
const V6_BLOCKED: [string, number][] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['2620:4f:8000::', 48],
  ['3fff::', 20],
];

const v4Blocked = new BlockList();
for (const [net, bits] of V4_BLOCKED) v4Blocked.addSubnet(net, bits, 'ipv4');
const v6Global = new BlockList();
v6Global.addSubnet('2000::', 3, 'ipv6');
const v6Blocked = new BlockList();
for (const [net, bits] of V6_BLOCKED) v6Blocked.addSubnet(net, bits, 'ipv6');

/** True only for globally routable unicast addresses. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !v4Blocked.check(address, 'ipv4');
  if (family === 6) {
    return (
      !address.includes('%') && v6Global.check(address, 'ipv6') && !v6Blocked.check(address, 'ipv6')
    );
  }
  return false;
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface TransportRequest {
  url: URL;
  address: ResolvedAddress;
  headers: Record<string, string>;
  signal: AbortSignal;
}

export type SafeTransport = (req: TransportRequest) => Promise<IncomingMessage>;
export type Resolver = (host: string) => Promise<ResolvedAddress[]>;

export interface SafeFetchOptions {
  resolve?: Resolver;
  transport?: SafeTransport;
  timeoutMs?: number;
  maxBytes?: number;
}

/** Connects to the pre-vetted address while keeping SNI and certificate checks on the hostname. */
export const pinnedHttpsTransport: SafeTransport = ({ url, address, headers, signal }) =>
  new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: url.hostname,
        servername: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers,
        signal,
        agent: false,
        lookup: (_host, opts, cb) => {
          if (opts.all) cb(null, [address]);
          else cb(null, address.address, address.family);
        },
      },
      resolve,
    );
    req.on('error', reject);
    req.end();
  });

const defaultResolver: Resolver = (host) => lookup(host, { all: true, order: 'verbatim' });

export function parseSafeUrl(input: string): URL {
  const url = URL.parse(input);
  if (!url) throw new SsrfError('Invalid URL');
  if (url.protocol !== 'https:') throw new SsrfError('Only https URLs are allowed');
  if (url.port !== '') throw new SsrfError('Only port 443 is allowed');
  if (url.username || url.password) throw new SsrfError('Credentials in URLs are not allowed');
  const host = url.hostname.replace(/\.$/, '');
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) throw new SsrfError('IP literals are not allowed');
  if (!host.includes('.') || /\.(localhost|local|internal|home\.arpa|lan)$/.test(host)) {
    throw new SsrfError('Internal hostnames are not allowed');
  }
  return url;
}

async function readCapped(res: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers['content-length'] ?? 0);
  if (declared > maxBytes) {
    res.destroy();
    throw new SsrfError('Response too large');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) {
      res.destroy();
      throw new SsrfError('Response too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(new SsrfError('Request timed out'));
    };
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** A GET-only fetch for untrusted URLs such as client metadata documents and JWKS. */
export function createSafeFetch(options: SafeFetchOptions = {}): FetchLike {
  const resolve = options.resolve ?? defaultResolver;
  const transport = options.transport ?? pinnedHttpsTransport;
  const timeoutMs = options.timeoutMs ?? 3_000;
  const maxBytes = options.maxBytes ?? 16 * 1024;

  return async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET') throw new SsrfError('Only GET is allowed');
    const url = parseSafeUrl(input instanceof Request ? input.url : input.toString());
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout;

    const addresses = await abortable(resolve(url.hostname), signal);
    const [address] = addresses;
    if (!address) throw new SsrfError('Host did not resolve');
    if (!addresses.every((a) => isPublicAddress(a.address))) {
      throw new SsrfError('Host resolves to a non-public address');
    }

    const res = await abortable(
      transport({
        url,
        address,
        signal,
        headers: {
          accept: 'application/json',
          'accept-encoding': 'identity',
          'user-agent': 'couchers-mcp',
        },
      }),
      signal,
    );
    const status = res.statusCode ?? 502;
    if (status >= 300 && status < 400) {
      res.destroy();
      throw new SsrfError('Redirects are not allowed');
    }
    const body = await abortable(readCapped(res, maxBytes), signal);
    const headers = new Headers();
    for (const name of ['content-type', 'cache-control', 'expires', 'etag']) {
      const value = res.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
    const empty = status === 204 || status === 205;
    return new Response(empty ? null : new Uint8Array(body), {
      status: status < 200 || status > 599 ? 502 : status,
      headers,
    });
  };
}
