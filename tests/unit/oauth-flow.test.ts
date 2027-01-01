import { describe, expect, it } from 'vitest';
import {
  handleAuthorize,
  handleLogin,
  handleRegister,
  handleToken,
  verifyAccessToken,
} from '../../src/auth/oauth-as.js';
import { hashPassword } from '../../src/auth/password.js';
import { fetchClientMetadata } from '../../src/auth/cimd.js';
import { baseConfig } from '../helpers/runtime.js';
import { createHash } from 'node:crypto';

describe('OAuth authorization code flow', () => {
  it('issues an audience-bound token after PKCE login', async () => {
    const passwordHash = await hashPassword('operator-secret');
    const config = baseConfig({
      transport: 'http',
      operatorPasswordHash: passwordHash,
      publicUrl: 'http://127.0.0.1:8787',
      oauthIssuer: 'http://127.0.0.1:8787',
    });
    const registered = await handleRegister(
      new Request('http://127.0.0.1/oauth/register', {
        method: 'POST',
        body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:9999/cb'] }),
      }),
    );
    const client = (await registered.json()) as { client_id: string };
    const verifier = 'a'.repeat(64);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authorize = await handleAuthorize(
      new Request(
        `http://127.0.0.1:8787/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9999/cb')}&code_challenge=${challenge}&code_challenge_method=S256&state=xyz&resource=${encodeURIComponent('http://127.0.0.1:8787/mcp')}`,
      ),
    );
    const html = await authorize.text();
    const nonce = html.match(/name="nonce" value="([^"]+)"/)?.[1];
    expect(nonce).toBeTruthy();
    const loginBody = new FormData();
    loginBody.set('nonce', nonce ?? '');
    loginBody.set('password', 'operator-secret');
    const login = await handleLogin(
      new Request('http://127.0.0.1:8787/oauth/login', { method: 'POST', body: loginBody }),
      { ...config, operatorPasswordHash: passwordHash },
    );
    expect(login.status).toBe(302);
    const location = new URL(login.headers.get('location') ?? '');
    expect(location.searchParams.get('iss')).toBe('http://127.0.0.1:8787');
    const tokenRes = await handleToken(
      new Request('http://127.0.0.1:8787/oauth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: location.searchParams.get('code') ?? '',
          code_verifier: verifier,
          redirect_uri: 'http://127.0.0.1:9999/cb',
          client_id: client.client_id,
        }),
      }),
      { ...config, operatorPasswordHash: passwordHash },
    );
    const tokenBody = (await tokenRes.json()) as { access_token: string };
    const verified = await verifyAccessToken(tokenBody.access_token, {
      ...config,
      operatorPasswordHash: passwordHash,
    });
    expect(verified.resource.href).toContain('/mcp');
  });

  it('rejects CIMD fetches to blocked hosts', async () => {
    await expect(fetchClientMetadata('https://127.0.0.1/client.json')).rejects.toThrow(/blocked/);
  });
});
