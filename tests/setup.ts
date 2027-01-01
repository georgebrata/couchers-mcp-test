import { afterEach } from 'vitest';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const originalFetch = globalThis.fetch;

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' || input instanceof URL ? new URL(input) : new URL(input.url);
  if (!LOOPBACK.has(url.hostname) && process.env['COUCHERS_ALLOW_NETWORK'] !== '1') {
    throw new Error(`Unit tests must not open non-loopback sockets: ${url.href}`);
  }
  return originalFetch(input, init);
}) as typeof fetch;

afterEach(() => {
  // Keep the fetch guard installed for the whole suite.
});
