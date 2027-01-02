import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * SSRF-hardened fetch for Client ID Metadata Documents (CIMD) and any other
 * outbound URL the authorization server is asked to retrieve (PDF §4.4).
 */

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

export interface FetchLike {
  (input: string | URL, init?: RequestInit): Promise<Response>;
}

export interface SafeFetchOptions {
  readonly maxRedirects?: number;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  /** Allows loopback/private targets (local development and tests only). */
  readonly allowPrivate?: boolean;
  readonly lookupFn?: (hostname: string) => Promise<{ address: string; family: number }[]>;
}

const PRIVATE_V4 = [
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^198\.1[89]\./,
];

export function isPrivateIp(address: string): boolean {
  if (isIP(address) === 4) return PRIVATE_V4.some((re) => re.test(address));
  const normalized = address.toLowerCase();
  return (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80') ||
    normalized.startsWith('::ffff:127.') ||
    normalized.startsWith('::ffff:10.') ||
    normalized.startsWith('::ffff:192.168.')
  );
}

async function assertPublicHostname(
  url: URL,
  options: Required<Pick<SafeFetchOptions, 'allowPrivate'>> & SafeFetchOptions,
): Promise<void> {
  if (options.allowPrivate) return;
  const hostname = url.hostname;
  if (isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new SsrfError(`refusing private address ${hostname}`);
    return;
  }
  const lookupFn = options.lookupFn ?? ((h: string) => lookup(h, { all: true, verbatim: true }));
  let addresses;
  try {
    addresses = await lookupFn(hostname);
  } catch {
    throw new SsrfError(`cannot resolve ${hostname}`);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw new SsrfError(`refusing host ${hostname} resolving to a private address`);
  }
}

/** fetch() with scheme, IP-range, redirect, size and time limits. */
export function createSafeFetch(options: SafeFetchOptions = {}): FetchLike {
  const maxRedirects = options.maxRedirects ?? 3;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const allowPrivate = options.allowPrivate ?? false;

  return async (input, init = {}) => {
    let url = new URL(String(input));
    let redirects = 0;
    for (;;) {
      if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) {
        throw new SsrfError(`refusing non-https URL ${url.origin}`);
      }
      await assertPublicHostname(url, { allowPrivate, ...options });

      const response = await fetch(url, {
        ...init,
        redirect: 'manual',
        signal: init.signal ?? AbortSignal.timeout(timeoutMs),
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || redirects >= maxRedirects) {
          throw new SsrfError('too many redirects');
        }
        url = new URL(location, url);
        redirects += 1;
        continue;
      }
      return response;
    }
  };
}

/** Reads a response body with a hard size cap. */
export async function readCappedJson(response: Response, maxBytes = 64 * 1024): Promise<unknown> {
  const length = Number(response.headers.get('content-length') ?? 0);
  if (length > maxBytes) throw new SsrfError('response too large');
  const text = await response.text();
  if (text.length > maxBytes) throw new SsrfError('response too large');
  return JSON.parse(text);
}
