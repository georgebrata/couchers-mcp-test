import { createHash, randomBytes } from 'node:crypto';
import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from '@modelcontextprotocol/client';
import { createApp } from '../../src/app.js';
import { hashPassphrase } from '../../src/auth/passphrase.js';
import type { FetchLike } from '../../src/auth/safe-fetch.js';
import { loadConfig, type Env } from '../../src/config.js';
import type { RpcTransport } from '../../src/grpc/channel.js';
import { Secret } from '../../src/security/redaction.js';
import { startHttp, type HttpOverrides } from '../../src/transports/http.js';
import { SCOPED_KEY } from '../fake-backend/server.js';
import { freePort } from './raw-http.js';
import { captureLogger, FAST_RETRY, memoryTransport, WIDE_LIMITS, type Loose } from './harness.js';

export const PASSPHRASE = 'correct horse battery staple';
export const CHEAP_COST = { memory: 64, passes: 1, parallelism: 1 };
export const REDIRECT = 'http://127.0.0.1:33418/callback';

let cachedHash: Promise<string> | undefined;
export const testHash = () => (cachedHash ??= hashPassphrase(PASSPHRASE, CHEAP_COST));

export async function startTestServer(
  env: Env = {},
  overrides: HttpOverrides & { transport?: RpcTransport } = {},
) {
  const config = loadConfig(
    { MCP_PORT: String(await freePort()), MCP_OPERATOR_PASSPHRASE_HASH: await testHash(), ...env },
    'http',
  );
  const logs = captureLogger();
  const transport = overrides.transport ?? memoryTransport();
  const app = await createApp(config, new Secret(SCOPED_KEY), logs.logger, {
    transport,
    retry: FAST_RETRY,
    limits: WIDE_LIMITS,
  });
  const server = await startHttp(app, { drainTimeoutMs: 500, ...overrides });
  return { ...server, logs, transport, mcp: `${server.url}/mcp` };
}

/** Minimal cookie-keeping browser. */
export class Browser {
  readonly cookies = new Map<string, string>();
  constructor(readonly base: string) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(path, this.base);
    const headers = new Headers(init.headers);
    const jar = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (jar) headers.set('cookie', jar);
    const res = await fetch(url, { ...init, headers, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair = ''] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      if (!value || /expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  async open(authorizeUrl: string | URL) {
    const start = await this.request(authorizeUrl.toString());
    const location = start.headers.get('location') ?? '';
    if (!location.includes('/oauth/interaction/')) {
      throw new Error(
        `authorize failed: ${start.status} ${location} ${(await start.text()).split('<main>').pop()}`,
      );
    }
    const page = await this.request(location);
    const html = await page.text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? '';
    const scopes = [...html.matchAll(/name="scope" value="([^"]+)"/g)].map((m) => m[1] ?? '');
    return { location, page, html, csrf, scopes };
  }

  submit(location: string, fields: [string, string][], headers: Record<string, string> = {}) {
    return this.request(location, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: this.base,
        ...headers,
      },
      body: new URLSearchParams(fields).toString(),
    });
  }

  async follow(res: Response): Promise<URL> {
    const next = res.headers.get('location');
    if (!next)
      throw new Error(
        `expected redirect, got ${res.status}: ${(await res.text()).split('<main>').pop()}`,
      );
    const done = await this.request(next);
    const target = done.headers.get('location');
    if (!target)
      throw new Error(
        `expected callback, got ${done.status}: ${(await done.text()).split('<main>').pop()}`,
      );
    return new URL(target);
  }

  async approve(authorizeUrl: string | URL, only?: string[]): Promise<URL> {
    const form = await this.open(authorizeUrl);
    const res = await this.submit(form.location, [
      ['csrf', form.csrf],
      ['decision', 'allow'],
      ['passphrase', PASSPHRASE],
      ...(only ?? form.scopes).map((s): [string, string] => ['scope', s]),
    ]);
    return this.follow(res);
  }
}

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export async function register(base: string, body: Record<string, unknown> = {}) {
  const res = await fetch(`${base}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test Client',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      ...body,
    }),
  });
  return { status: res.status, body: (await res.json()) as Loose };
}

export function authorizeUrl(base: string, params: Record<string, string | undefined>) {
  const url = new URL('/oauth/authorize', base);
  const all = { response_type: 'code', redirect_uri: REDIRECT, state: 'st', ...params };
  for (const [k, v] of Object.entries(all) as [string, string | undefined][])
    if (v !== undefined) url.searchParams.set(k, v);
  return url;
}

export async function postForm(base: string, path: string, params: Record<string, string>) {
  const res = await fetch(`${base}${path}`, { method: 'POST', body: new URLSearchParams(params) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {} };
}

/** Runs a full manual authorization code flow. */
export async function obtainTokens(
  base: string,
  opts: { clientId?: string; scope?: string; only?: string[]; resource?: string } = {},
) {
  const clientId = opts.clientId ?? ((await register(base)).body.client_id as string);
  const { verifier, challenge } = pkce();
  const browser = new Browser(base);
  const cb = await browser.approve(
    authorizeUrl(base, {
      client_id: clientId,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: opts.scope,
      resource: opts.resource,
    }),
    opts.only,
  );
  const code = cb.searchParams.get('code') ?? '';
  const exchange = {
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: clientId,
    redirect_uri: REDIRECT,
  };
  const tokens = await postForm(base, '/oauth/token', exchange);
  return { clientId, cb, code, exchange, tokens: tokens.body, status: tokens.status, browser };
}

export function cimdFetch(docs: Record<string, unknown>): FetchLike {
  return (input) => {
    const doc = docs[input instanceof Request ? input.url : input.toString()];
    return Promise.resolve(doc ? Response.json(doc) : new Response('missing', { status: 404 }));
  };
}

export class MemoryOAuthProvider implements OAuthClientProvider {
  info: StoredOAuthClientInformation | undefined;
  stored: StoredOAuthTokens | undefined;
  verifier = '';
  authUrl: URL | undefined;
  discovery: OAuthDiscoveryState | undefined;
  clientMetadataUrl?: string;

  constructor(cimd?: string) {
    if (cimd) this.clientMetadataUrl = cimd;
  }
  get redirectUrl() {
    return REDIRECT;
  }
  get clientMetadata() {
    return {
      client_name: 'SDK test client',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    };
  }
  state() {
    return 'sdk-state';
  }
  clientInformation() {
    return this.info;
  }
  saveClientInformation(info: StoredOAuthClientInformation) {
    this.info = info;
  }
  tokens() {
    return this.stored;
  }
  saveTokens(tokens: StoredOAuthTokens) {
    this.stored = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.authUrl = url;
  }
  saveCodeVerifier(v: string) {
    this.verifier = v;
  }
  codeVerifier() {
    return this.verifier;
  }
  saveDiscoveryState(s: OAuthDiscoveryState) {
    this.discovery = s;
  }
  discoveryState() {
    return this.discovery;
  }
}
