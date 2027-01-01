import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pkcePair, startHttpHarness, type HttpHarness } from '../support/http-harness.js';

class CookieJar {
  private readonly cookies = new Map<string, string>();

  absorb(response: Response): void {
    for (const item of response.headers.getSetCookie()) {
      const pair = item.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

describe('OAuth sign-in', () => {
  let harness: HttpHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it('registers a client, signs in, and calls MCP', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'couchers-oauth-'));
    harness = await startHttpHarness(path.join(dir, 'oauth.sqlite'));
    const { baseUrl, password } = harness;
    const jar = new CookieJar();

    const health = await fetch(`${baseUrl}/healthz`);
    expect(health.status).toBe(200);

    const registration = await fetch(`${baseUrl}/oauth/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['http://127.0.0.1:8787/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        client_name: 'Test Client',
      }),
    });
    expect(registration.status).toBe(201);
    const client = (await registration.json()) as { client_id: string };

    const { verifier, challenge } = pkcePair();
    const authorize = new URL(`${baseUrl}/oauth/auth`);
    authorize.searchParams.set('client_id', client.client_id);
    authorize.searchParams.set('redirect_uri', 'http://127.0.0.1:8787/callback');
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set(
      'scope',
      'couchers:profiles couchers:inbox couchers:events offline_access',
    );
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');
    authorize.searchParams.set('resource', `${baseUrl}/mcp`);
    authorize.searchParams.set('state', 'xyz');

    const first = await fetch(authorize, { redirect: 'manual' });
    jar.absorb(first);
    expect([302, 303]).toContain(first.status);
    const loginUrl = new URL(first.headers.get('location') ?? '', baseUrl);
    const loginPage = await fetch(loginUrl, { headers: { cookie: jar.header() } });
    jar.absorb(loginPage);
    const csrf = /name="csrf" value="([^"]+)"/.exec(await loginPage.text())?.[1];
    expect(csrf).toBeDefined();

    const login = await fetch(loginUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: jar.header(),
        origin: baseUrl,
      },
      body: new URLSearchParams({ csrf: csrf ?? '', password }),
    });
    jar.absorb(login);
    expect([302, 303]).toContain(login.status);

    const resumeAfterLogin = await fetch(new URL(login.headers.get('location') ?? '', baseUrl), {
      redirect: 'manual',
      headers: { cookie: jar.header() },
    });
    jar.absorb(resumeAfterLogin);
    expect([302, 303]).toContain(resumeAfterLogin.status);
    const consentUrl = new URL(resumeAfterLogin.headers.get('location') ?? '', baseUrl);
    const consentPage = await fetch(consentUrl, { headers: { cookie: jar.header() } });
    jar.absorb(consentPage);
    const consentHtml = await consentPage.text();
    expect(consentHtml).toContain('Allow access');
    const consentCsrf = /name="csrf" value="([^"]+)"/.exec(consentHtml)?.[1];
    const consent = await fetch(consentUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: jar.header(),
        origin: baseUrl,
      },
      body: new URLSearchParams([
        ['csrf', consentCsrf ?? ''],
        ['decision', 'allow'],
        ['scope', 'couchers:profiles'],
        ['scope', 'couchers:inbox'],
        ['scope', 'couchers:events'],
      ]),
    });
    jar.absorb(consent);
    expect([302, 303]).toContain(consent.status);
    const resume = await fetch(new URL(consent.headers.get('location') ?? '', baseUrl), {
      redirect: 'manual',
      headers: { cookie: jar.header() },
    });
    jar.absorb(resume);
    const redirected = resume.headers.get('location') ?? consent.headers.get('location') ?? '';
    const code = new URL(redirected, 'http://127.0.0.1:8787').searchParams.get('code');
    expect(code).toBeTruthy();
    expect(new URL(redirected, 'http://127.0.0.1:8787').searchParams.get('iss')).toBe(baseUrl);

    const tokenResponse = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code ?? '',
        redirect_uri: 'http://127.0.0.1:8787/callback',
        client_id: client.client_id,
        code_verifier: verifier,
        resource: `${baseUrl}/mcp`,
      }),
    });
    expect(tokenResponse.status).toBe(200);
    const tokens = (await tokenResponse.json()) as { access_token: string };
    expect(tokens.access_token).toBeTruthy();

    const mcp = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${tokens.access_token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'oauth-test', version: '0.0.0' },
        },
      }),
    });
    expect(mcp.status).toBe(200);
  });

  it('rejects a wrong operator password', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'couchers-oauth-'));
    harness = await startHttpHarness(path.join(dir, 'oauth.sqlite'));
    const { baseUrl } = harness;
    const registration = await fetch(`${baseUrl}/oauth/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['http://127.0.0.1:8787/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    });
    const client = (await registration.json()) as { client_id: string };
    const { challenge } = pkcePair();
    const authorize = new URL(`${baseUrl}/oauth/auth`);
    authorize.searchParams.set('client_id', client.client_id);
    authorize.searchParams.set('redirect_uri', 'http://127.0.0.1:8787/callback');
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');
    authorize.searchParams.set('resource', `${baseUrl}/mcp`);
    const first = await fetch(authorize, { redirect: 'manual' });
    const loginUrl = new URL(first.headers.get('location') ?? '', baseUrl);
    const jarCookie = first.headers
      .getSetCookie()
      .map((item) => item.split(';')[0])
      .join('; ');
    const loginPage = await fetch(loginUrl, { headers: { cookie: jarCookie } });
    const csrf = /name="csrf" value="([^"]+)"/.exec(await loginPage.text())?.[1];
    const csrfCookie = loginPage.headers
      .getSetCookie()
      .map((item) => item.split(';')[0])
      .join('; ');
    const login = await fetch(loginUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `${jarCookie}; ${csrfCookie}`,
        origin: baseUrl,
      },
      body: new URLSearchParams({ csrf: csrf ?? '', password: 'wrong' }),
    });
    expect(login.status).toBe(401);
  });

  it('rejects a forged Host header', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'couchers-oauth-'));
    harness = await startHttpHarness(path.join(dir, 'oauth.sqlite'));
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        `${harness?.baseUrl}/mcp`,
        { method: 'POST', headers: { host: 'evil.example', 'content-type': 'application/json' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
    expect(status).toBe(403);
  });
});
