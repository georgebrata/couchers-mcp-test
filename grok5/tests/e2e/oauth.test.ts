import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LoginGuard } from '../../src/auth/passphrase.js';
import { createSafeFetch } from '../../src/auth/safe-fetch.js';
import { SCOPED_KEY } from '../fake-backend/server.js';
import type { Loose } from '../helpers/harness.js';
import { callTool, ERAS, testClient } from '../helpers/mcp.js';
import {
  authorizeUrl,
  Browser,
  cimdFetch,
  MemoryOAuthProvider,
  obtainTokens,
  PASSPHRASE,
  pkce,
  postForm,
  REDIRECT,
  register,
  startTestServer,
} from '../helpers/oauth.js';

import { rawRequest } from '../helpers/raw-http.js';

type Server = Awaited<ReturnType<typeof startTestServer>>;

const CIMD = 'https://client.example.com/oauth/metadata.json';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const JWT_CIMD = 'https://jwt.example.com/client.json';
const docs = {
  [CIMD]: {
    client_id: CIMD,
    client_name: 'Example <b>Client</b>',
    client_uri: 'https://client.example.com',
    logo_uri: 'https://client.example.com/logo.png',
    redirect_uris: ['http://127.0.0.1/callback', 'https://client.example.com/cb'],
    grant_types: ['authorization_code', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: 'openid profile',
  },
  [JWT_CIMD]: {
    client_id: JWT_CIMD,
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_signing_alg: 'ES256',
    jwks_uri: 'https://jwt.example.com/jwks',
  },
  'https://jwt.example.com/jwks': {
    keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'c1', alg: 'ES256', use: 'sig' }],
  },
};

async function listTools(server: Server, token: string, query = '') {
  const client = testClient('modern');
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.mcp + query), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  const { tools } = await client.listTools();
  await client.close();
  return tools.map((t) => t.name);
}

const status = async (server: Server, token: string) =>
  (
    await fetch(server.mcp, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}',
    })
  ).status;

describe('OAuth 2.1', () => {
  let server: Server;
  beforeAll(async () => {
    server = await startTestServer(
      { COUCHERS_ENABLE_MESSAGES: 'true' },
      { fetch: cimdFetch(docs) },
    );
  });
  afterAll(() => server.close());

  it('challenges unauthenticated requests and serves discovery', async () => {
    const res = await fetch(server.mcp, { method: 'POST' });
    expect(res.status).toBe(401);
    const prmUrl = `${server.url}/.well-known/oauth-protected-resource/mcp`;
    expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${prmUrl}"`);
    const prm = (await (await fetch(prmUrl)).json()) as Loose;
    expect(prm).toMatchObject({ resource: server.mcp, authorization_servers: [server.url] });
    expect(prm.scopes_supported).toContain('couchers:messages');
    const root = await fetch(`${server.url}/.well-known/oauth-protected-resource`);
    expect(await root.json()).toEqual(prm);
    const as = (await (
      await fetch(`${server.url}/.well-known/oauth-authorization-server`)
    ).json()) as Loose;
    expect(as).toMatchObject({
      issuer: server.url,
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      registration_endpoint: `${server.url}/oauth/register`,
    });
    expect(as.scopes_supported).not.toContain('offline_access');
    expect((await fetch(prmUrl, { method: 'OPTIONS' })).status).toBe(204);
    expect((await fetch(prmUrl, { method: 'POST' })).status).toBe(405);
  });

  it.each([
    ['DCR', undefined, ERAS[0]],
    ['CIMD', CIMD, ERAS[1]],
  ] as const)('completes the SDK client flow with %s', async (_n, cimd, era) => {
    const provider = new MemoryOAuthProvider(cimd);
    const transport = () =>
      new StreamableHTTPClientTransport(new URL(server.mcp), { authProvider: provider });
    const first = transport();
    await expect(testClient(era).connect(first)).rejects.toBeInstanceOf(UnauthorizedError);
    if (!provider.authUrl) throw new Error('no redirect');
    const cb = await new Browser(server.url).approve(provider.authUrl);
    expect(cb.searchParams.get('state')).toBe('sdk-state');
    expect(cb.searchParams.get('iss')).toBe(server.url);
    await first.finishAuth(cb.searchParams);
    expect(provider.stored?.refresh_token).toBeTruthy();

    const client = testClient(era);
    await client.connect(transport());
    expect(client.getProtocolEra()).toBe(era);
    expect((await client.listTools()).tools).toHaveLength(22);
    expect((await callTool(client, 'couchers_ping')).isError).toBe(false);
    await client.close();
  });

  it('makes the SDK client reject a mismatched iss', async () => {
    const provider = new MemoryOAuthProvider();
    const t = new StreamableHTTPClientTransport(new URL(server.mcp), { authProvider: provider });
    await expect(testClient('modern').connect(t)).rejects.toBeInstanceOf(UnauthorizedError);
    const cb = await new Browser(server.url).approve(provider.authUrl ?? '');
    cb.searchParams.set('iss', 'https://evil.example.com');
    await expect(t.finishAuth(cb.searchParams)).rejects.toThrow(/issuer/i);
  });

  it('rotates refresh tokens and revokes the grant on reuse', async () => {
    const { clientId, tokens } = await obtainTokens(server.url);
    expect(tokens.expires_in).toBe(900);
    expect(tokens.token_type).toBe('Bearer');
    const refresh = (t: string) =>
      postForm(server.url, '/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: t,
        client_id: clientId,
      });
    const next = await refresh(tokens.refresh_token);
    expect(next.status).toBe(200);
    expect(next.body.refresh_token).not.toBe(tokens.refresh_token);
    expect(await listTools(server, next.body.access_token)).toHaveLength(22);
    expect((await refresh(tokens.refresh_token)).body.error).toBe('invalid_grant');
    expect(await status(server, next.body.access_token)).toBe(401);
  });

  it('revokes tokens immediately', async () => {
    const { clientId, tokens } = await obtainTokens(server.url);
    const r = await postForm(server.url, '/oauth/revoke', {
      token: tokens.access_token,
      client_id: clientId,
    });
    expect(r.status).toBe(200);
    expect(await status(server, tokens.access_token)).toBe(401);
  });

  it('limits tools to granted scopes and the toolsets query', async () => {
    const { tokens } = await obtainTokens(server.url, {
      scope: 'couchers:events couchers:inbox couchers:messages offline_access',
      only: ['couchers:events', 'couchers:inbox'],
      resource: `${server.mcp}?toolsets=events`,
    });
    expect(tokens.scope).toBe('couchers:inbox couchers:events');
    expect(await listTools(server, tokens.access_token)).toHaveLength(10);
    expect(await listTools(server, tokens.access_token, '?toolsets=events,profiles')).toHaveLength(
      4,
    );
    const bad = await fetch(`${server.mcp}?toolsets=nope`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    expect(bad.status).toBe(400);
  });

  it('supports pre-existing sessions with consent only', async () => {
    const { clientId, browser } = await obtainTokens(server.url);
    const form = await browser.open(
      authorizeUrl(server.url, {
        client_id: clientId,
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
      }),
    );
    expect(form.html).not.toContain('type="password"');
    const cb = await browser.follow(
      await browser.submit(form.location, [
        ['csrf', form.csrf],
        ['decision', 'allow'],
        ['scope', 'couchers:events'],
      ]),
    );
    expect(cb.searchParams.get('code')).toBeTruthy();
  });

  it('supports private_key_jwt CIMD clients', async () => {
    const { verifier, challenge } = pkce();
    const cb = await new Browser(server.url).approve(
      authorizeUrl(server.url, {
        client_id: JWT_CIMD,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }),
    );
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const input = `${enc({ alg: 'ES256', kid: 'c1' })}.${enc({
      iss: JWT_CIMD,
      sub: JWT_CIMD,
      aud: server.url,
      jti: randomUUID(),
      exp: Math.floor(Date.now() / 1000) + 60,
    })}`;
    const sig = sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    const r = await postForm(server.url, '/oauth/token', {
      grant_type: 'authorization_code',
      code: cb.searchParams.get('code') ?? '',
      code_verifier: verifier,
      client_id: JWT_CIMD,
      redirect_uri: REDIRECT,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: `${input}.${sig.toString('base64url')}`,
    });
    expect(r.body.error).toBeUndefined();
    expect(r.body.access_token).toBeTruthy();
  });

  it('renders an escaped, hardened consent page', async () => {
    const form = await new Browser(server.url).open(
      authorizeUrl(server.url, {
        client_id: CIMD,
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
      }),
    );
    expect(form.html).toContain('Example &lt;b&gt;Client&lt;/b&gt;');
    expect(form.html).toContain('client.example.com');
    expect(form.html).toContain('runs on your own computer');
    expect(form.html).not.toContain('logo.png');
    expect(form.page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(form.page.headers.get('x-frame-options')).toBe('DENY');
  });

  describe('negative cases', () => {
    let clientId: string;
    beforeAll(async () => {
      clientId = (await register(server.url)).body.client_id as string;
    });
    const params = (extra: Record<string, string | undefined> = {}) =>
      authorizeUrl(server.url, {
        client_id: clientId,
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
        ...extra,
      });
    const errorOf = async (url: URL) => {
      const res = await fetch(url, { redirect: 'manual' });
      return new URL(res.headers.get('location') ?? 'http://x/').searchParams;
    };

    it('requires PKCE S256', async () => {
      const missing = await errorOf(
        params({ code_challenge: undefined, code_challenge_method: undefined }),
      );
      expect(missing.get('error')).toBe('invalid_request');
      expect(missing.get('iss')).toBe(server.url);
      const plain = await errorOf(params({ code_challenge_method: 'plain' }));
      expect(plain.get('error')).toBe('invalid_request');
    });

    it('rejects foreign and multiple resources', async () => {
      expect(
        (await errorOf(params({ resource: 'https://other.example.com/mcp' }))).get('error'),
      ).toBe('invalid_target');
      const multi = params({ resource: server.mcp });
      multi.searchParams.append('resource', `${server.mcp}/`);
      expect((await errorOf(multi)).get('error')).toBe('invalid_target');
    });

    it('rejects a wrong verifier and a replayed code', async () => {
      const { verifier, challenge } = pkce();
      const cb = await new Browser(server.url).approve(params({ code_challenge: challenge }));
      const exchange = {
        grant_type: 'authorization_code',
        code: cb.searchParams.get('code') ?? '',
        client_id: clientId,
        redirect_uri: REDIRECT,
      };
      const wrong = await postForm(server.url, '/oauth/token', {
        ...exchange,
        code_verifier: pkce().verifier,
      });
      expect(wrong.body.error).toBe('invalid_grant');
      const good = await postForm(server.url, '/oauth/token', {
        ...exchange,
        code_verifier: verifier,
      });
      expect(good.status).toBe(200);
      const replay = await postForm(server.url, '/oauth/token', {
        ...exchange,
        code_verifier: verifier,
      });
      expect(replay.body.error).toBe('invalid_grant');
      expect(await status(server, good.body.access_token)).toBe(401);
    });

    it('rejects unknown tokens and the Couchers key', async () => {
      expect(await status(server, SCOPED_KEY)).toBe(401);
      expect(await status(server, 'short')).toBe(401);
    });

    it('rejects unsafe registrations', async () => {
      for (const uri of ['http://evil.example.com/cb', 'myapp://cb', 'javascript:alert(1)']) {
        expect((await register(server.url, { redirect_uris: [uri] })).status).toBe(400);
      }
    });

    it('shows an error page for unknown clients', async () => {
      const res = await fetch(params({ client_id: 'unknown-client' }), {
        headers: { accept: 'text/html' },
      });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain('Authorization failed');
    });

    it('protects the consent form', async () => {
      const b = new Browser(server.url);
      const form = await b.open(params());
      const fields: [string, string][] = [
        ['csrf', form.csrf],
        ['decision', 'allow'],
        ['passphrase', PASSPHRASE],
      ];
      expect(
        (await b.submit(form.location, fields, { origin: 'https://evil.example.com' })).status,
      ).toBe(403);
      expect((await b.submit(form.location, [['csrf', 'nope']])).status).toBe(403);
      expect((await b.submit(form.location, fields, { 'content-type': 'text/plain' })).status).toBe(
        415,
      );
      expect((await b.submit(form.location, [['csrf', 'x'.repeat(9000)]])).status).toBe(413);
      expect((await b.request(form.location, { method: 'PUT' })).status).toBe(405);
      expect((await fetch(new URL(form.location, server.url))).status).toBe(400);
      expect((await b.submit(form.location, fields)).status).toBe(400);
      expect(
        (
          await b.submit(form.location, [
            ...fields.slice(0, 2),
            ['passphrase', 'wrong'],
            ['scope', 'couchers:events'],
          ])
        ).status,
      ).toBe(401);
      const denied = await b.follow(
        await b.submit(form.location, [
          ['csrf', form.csrf],
          ['decision', 'deny'],
        ]),
      );
      expect(denied.searchParams.get('error')).toBe('access_denied');
      expect(denied.searchParams.get('iss')).toBe(server.url);
    });
  });

  it('keeps secrets out of logs', () => {
    expect(server.logs.text()).toContain('oauth.granted');
    expect(server.logs.text()).not.toContain(PASSPHRASE);
  });
});

describe('OAuth configuration variants', () => {
  it('blocks SSRF through CIMD client IDs', async () => {
    const server = await startTestServer(
      {},
      {
        fetch: createSafeFetch({
          resolve: () => Promise.resolve([{ address: '169.254.169.254', family: 4 }]),
        }),
      },
    );
    for (const id of ['https://rebind.example.com/c.json', 'https://127.0.0.1/c.json']) {
      const res = await fetch(
        authorizeUrl(server.url, {
          client_id: id,
          code_challenge: pkce().challenge,
          code_challenge_method: 'S256',
        }),
        { redirect: 'manual' },
      );
      expect(res.status).toBe(400);
    }
    expect(server.logs.text()).toContain('non-public address');
    await server.close();
  });

  it('supports static clients, disabled DCR and login throttling', async () => {
    const server = await startTestServer(
      {
        MCP_ENABLE_DCR: 'false',
        MCP_STATIC_CLIENTS: JSON.stringify([
          { client_id: 'fixed-client', client_name: 'Fixed', redirect_uris: [REDIRECT] },
          { client_id: 'other-client', redirect_uris: ['https://app.example.com/cb'] },
        ]),
      },
      { guard: new LoginGuard(() => Promise.resolve(false), { perIp: 1 }) },
    );
    const as = (await (
      await fetch(`${server.url}/.well-known/oauth-authorization-server`)
    ).json()) as Loose;
    expect(as.registration_endpoint).toBeUndefined();
    expect((await fetch(`${server.url}/oauth/register`, { method: 'POST' })).status).toBe(404);
    const b = new Browser(server.url);
    const form = await b.open(
      authorizeUrl(server.url, {
        client_id: 'other-client',
        redirect_uri: 'https://app.example.com/cb',
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
      }),
    );
    expect(form.html).toContain('app.example.com');
    const attempt = () =>
      b.submit(form.location, [
        ['csrf', form.csrf],
        ['decision', 'allow'],
        ['scope', 'couchers:events'],
      ]);
    expect((await attempt()).status).toBe(401);
    const throttled = await attempt();
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get('retry-after')).toBeTruthy();
    await server.close();
  });

  it('rate limits dynamic registration', async () => {
    const server = await startTestServer();
    for (let i = 0; i < 10; i++) expect((await register(server.url)).status).toBe(201);
    expect((await register(server.url)).status).toBe(429);
    const big = await fetch(`${server.url}/oauth/token`, {
      method: 'POST',
      body: 'x'.repeat(20_000),
    });
    expect(big.status).toBe(413);
    await server.close();
  });

  it('keeps grants across restarts when persistence is enabled', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cmcp-auth-'));
    const env = { MCP_AUTH_STATE_DIR: dir, MCP_AUTH_STATE_KEY: 'k'.repeat(20) + 'Z9'.repeat(15) };
    const a = await startTestServer(env);
    const { clientId, tokens } = await obtainTokens(a.url);
    await a.close();
    const b = await startTestServer({ ...env, MCP_PORT: String(a.port) });
    const r = await rawRequest(b.port, {
      path: '/oauth/token',
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      }).toString(),
    });
    expect(r.status).toBe(200);
    await b.close();
    await expect(startTestServer({ ...env, MCP_AUTH_STATE_KEY: 'q'.repeat(50) })).rejects.toThrow(
      /decrypt/,
    );
    rmSync(dir, { recursive: true, force: true });
  });

  it('pins generated URLs and cookies to the configured public origin', async () => {
    const server = await startTestServer({ MCP_PUBLIC_URL: 'https://mcp.example.org' });
    const headers = {
      host: 'mcp.example.org',
      'x-forwarded-host': 'evil.test',
      'x-forwarded-proto': 'http',
    };
    const reg = await rawRequest(server.port, {
      path: '/oauth/register',
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }),
    });
    expect(reg.status).toBe(201);
    const url = authorizeUrl(server.url, {
      client_id: JSON.parse(reg.body).client_id,
      code_challenge: pkce().challenge,
      code_challenge_method: 'S256',
    });
    const res = await rawRequest(server.port, { path: url.pathname + url.search, headers });
    expect(res.status).toBe(303);
    const cookies = res.headers['set-cookie'] ?? [];
    expect(cookies.length).toBeGreaterThan(0);
    for (const c of cookies) expect(c).toMatch(/secure/i);
    const err = await rawRequest(server.port, {
      path: `/oauth/authorize?client_id=${String(JSON.parse(reg.body).client_id)}&response_type=code&redirect_uri=${encodeURIComponent(REDIRECT)}`,
      headers,
    });
    expect(new URL(err.headers.location ?? '').searchParams.get('iss')).toBe(
      'https://mcp.example.org',
    );
    expect((await rawRequest(server.port, { path: '/mcp' })).status).toBe(403);
    expect((await rawRequest(server.port, { path: '/healthz' })).status).toBe(200);
    await server.close();
  });
});

describe('real-world client metadata', () => {
  it('accepts published CIMD documents and common DCR shapes', async () => {
    const { readFileSync } = await import('node:fs');
    const published = JSON.parse(
      readFileSync(new URL('../fixtures/cimd-clients.json', import.meta.url), 'utf8'),
    ) as { client_id: string; client_name: string; redirect_uris: string[] }[];
    const server = await startTestServer(
      {},
      { fetch: cimdFetch(Object.fromEntries(published.map((d) => [d.client_id, d]))) },
    );
    for (const d of published) {
      const redirect = (d.redirect_uris[0] ?? '').replace('localhost/', 'localhost:51234/');
      const form = await new Browser(server.url).open(
        authorizeUrl(server.url, {
          client_id: d.client_id,
          redirect_uri: redirect,
          code_challenge: pkce().challenge,
          code_challenge_method: 'S256',
        }),
      );
      expect(form.html).toContain(d.client_name);
    }
    // RFC 7591 default auth method, an unrelated scope, and no application_type.
    const reg = await register(server.url, {
      token_endpoint_auth_method: undefined,
      scope: 'openid profile email',
      grant_types: ['authorization_code', 'refresh_token', 'client_credentials'],
      logo_uri: 'http://example.com/logo.png',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.application_type).toBe('native');
    expect(reg.body.client_secret).toBeTruthy();
    await server.close();
  });
});
