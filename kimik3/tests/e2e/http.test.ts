import { once } from 'node:events';
import http from 'node:http';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type App } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/observability/logger.js';
import { Secret } from '../../src/security/redaction.js';
import { startHttp, type HttpHandle } from '../../src/transports/http.js';
import { SCOPED_KEY, startFakeBackend, type FakeBackend } from '../fake-backend/server.js';
import { SAMPLE_ARGS } from '../fixtures/data.js';
import { callTool, ERAS, testClient } from '../helpers/mcp.js';
import { installNetworkGuard } from '../helpers/network-guard.js';
import { completeOAuthFlow } from '../helpers/oauth.js';
import { rawHttpRequest } from '../helpers/raw-http.js';

const STATIC_TOKEN = 'e2e-static-token-0123456789abcdef';
const OPERATOR_PASSPHRASE = 'e2e-operator-passphrase';

async function freePort(): Promise<number> {
  const server = http.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  server.close();
  await once(server, 'close');
  return port;
}

let backend: FakeBackend;
let app: App;
let handle: HttpHandle;
let baseUrl: string;

beforeAll(async () => {
  installNetworkGuard();
  backend = await startFakeBackend();
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const config = loadConfig({
    COUCHERS_GRPC_TARGET: backend.target,
    COUCHERS_INSECURE_LOCALHOST: 'true',
    COUCHERS_HTTP_PORT: String(port),
    COUCHERS_PUBLIC_URL: baseUrl,
    MCP_SERVER_TOKEN: STATIC_TOKEN,
    MCP_OPERATOR_PASSPHRASE: OPERATOR_PASSPHRASE,
  });
  app = createApp(config, createLogger('error'), {
    credential: { kind: 'env', key: Secret.of(SCOPED_KEY)! },
    cursorSecret: 'http-e2e-cursor-secret',
  });
  await app.verifyKeyScope();
  handle = await startHttp(app);
}, 60_000);

afterAll(async () => {
  await handle.close();
  await backend.stop();
});

function mcpFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${baseUrl}${path}`, { ...init, redirect: 'manual' });
}

describe('http transport basics', () => {
  it('serves /healthz without auth', async () => {
    const res = await mcpFetch('/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('serves /readyz once listening', async () => {
    const res = await mcpFetch('/readyz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ready' });
  });

  it('answers CORS preflight on /mcp and 404s unknown paths', async () => {
    const preflight = await mcpFetch('/mcp', {
      method: 'OPTIONS',
      headers: { origin: baseUrl },
    });
    expect(preflight.status).toBe(204);

    const missing = await mcpFetch('/nope');
    expect(missing.status).toBe(404);
  });

  it('rejects an invalid toolsets parameter with 400', async () => {
    const res = await mcpFetch('/mcp?toolsets=admin', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${STATIC_TOKEN}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects unauthenticated /mcp with 401 + RFC 9728 metadata link', async () => {
    const res = await mcpFetch('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(res.status).toBe(401);
    const wwwAuth = res.headers.get('www-authenticate') ?? '';
    expect(wwwAuth).toContain('Bearer');
    expect(wwwAuth).toContain('resource_metadata=');
  });

  it('publishes protected-resource and authorization-server metadata', async () => {
    const prm = await mcpFetch('/.well-known/oauth-protected-resource');
    expect(prm.status).toBe(200);
    const prmBody = (await prm.json()) as Record<string, unknown>;
    expect(prmBody['resource']).toBe(`${baseUrl}/mcp`);
    expect(prmBody['authorization_servers']).toEqual([baseUrl]);

    const as = await mcpFetch('/.well-known/oauth-authorization-server');
    expect(as.status).toBe(200);
    const asBody = (await as.json()) as Record<string, unknown>;
    expect(asBody['issuer']).toBe(baseUrl);
    expect(asBody['code_challenge_methods_supported']).toEqual(['S256']);
    expect(asBody['registration_endpoint']).toBe(`${baseUrl}/oauth/register`);
    expect(asBody['client_id_metadata_document_supported']).toBe(true);
    expect(asBody['authorization_response_iss_parameter_supported']).toBe(true);
  });

  it('rejects forged Host and Origin headers (DNS rebinding protection)', async () => {
    const port = Number(new URL(baseUrl).port);
    const badHost = await rawHttpRequest(port, {
      path: '/mcp',
      headers: { host: 'evil.example.org' },
      body: '{}',
    });
    expect(badHost.status).toBe(403);

    const badOrigin = await rawHttpRequest(port, {
      path: '/mcp',
      headers: {
        host: `127.0.0.1:${port}`,
        origin: 'https://evil.example.org',
        authorization: `Bearer ${STATIC_TOKEN}`,
      },
      body: '{}',
    });
    expect(badOrigin.status).toBe(403);
  });
});

describe('http transport with static bearer fallback', () => {
  it.each(ERAS)('serves tools in the %s era', async (era) => {
    const client = testClient(era);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${STATIC_TOKEN}` } },
      }),
    );
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(19);
    const ping = await callTool(client, 'couchers_ping', {});
    expect(ping.isError).toBe(false);
    const user = await callTool(client, 'couchers_get_user', SAMPLE_ARGS['couchers_get_user']);
    expect(user.isError).toBe(false);
    await client.close();
  });

  it('rejects a wrong bearer token', async () => {
    const res = await mcpFetch('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer wrong-token',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(res.status).toBe(401);
  });

  it('narrows the catalog with the toolsets query parameter', async () => {
    const client = testClient('modern');
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp?toolsets=events`), {
        requestInit: { headers: { authorization: `Bearer ${STATIC_TOKEN}` } },
      }),
    );
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(4);
    await client.close();
  });
});

describe('OAuth 2.1 + PKCE flow', () => {
  it('completes DCR, authorize, consent, token exchange, refresh and revocation', async () => {
    const flow = await completeOAuthFlow(baseUrl, { passphrase: OPERATOR_PASSPHRASE });
    expect(flow.accessToken.length).toBeGreaterThan(20);
    expect(flow.scope).toContain('couchers:profiles');

    // The issued token works against /mcp.
    const client = testClient('modern');
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${flow.accessToken}` } },
      }),
    );
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    await client.close();

    // Refresh rotation issues a new token.
    if (flow.refreshToken) {
      const refreshRes = await fetch(`${baseUrl}/oauth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: flow.refreshToken,
          client_id: flow.clientId,
        }),
      });
      expect(refreshRes.status).toBe(200);
      const rotated = (await refreshRes.json()) as { access_token: string; refresh_token?: string };
      expect(rotated.access_token).not.toBe(flow.accessToken);

      // Revocation kills the grant.
      const revokeRes = await fetch(`${baseUrl}/oauth/revoke`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          token: rotated.refresh_token ?? rotated.access_token,
          client_id: flow.clientId,
        }),
      });
      expect(revokeRes.status).toBe(200);
    }
  }, 60_000);

  it('rejects a wrong operator passphrase on the consent page', async () => {
    await expect(completeOAuthFlow(baseUrl, { passphrase: 'wrong-passphrase' })).rejects.toThrow();
  }, 60_000);

  it('returns access_denied when the operator denies consent', async () => {
    const { HttpClient, pkce } = await import('../helpers/oauth.js');
    const http = new HttpClient();
    const redirectUri = 'http://127.0.0.1:8788/callback';
    const registration = await http.fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'deny-test',
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: 'none',
        id_token_signed_response_alg: 'ES256',
      }),
    });
    const client = (await registration.json()) as { client_id: string };
    const { challenge } = pkce();
    const authorizeRes = await http.fetch(
      `${baseUrl}/oauth/authorize?${new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'couchers:profiles',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        resource: `${baseUrl}/mcp`,
      }).toString()}`,
    );
    const interaction = authorizeRes.headers.get('location') ?? '';
    const formPage = await http.fetch(new URL(interaction, baseUrl).toString());
    expect(formPage.status).toBe(200);
    const html = await formPage.text();
    const csrf = html.match(/name="csrf" value="([^"]+)"/)?.[1] ?? '';
    expect(csrf.length).toBeGreaterThan(10);

    // Bad CSRF is rejected with 403.
    const badCsrf = await http.fetch(new URL(interaction, baseUrl).toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        csrf: 'wrong',
        decision: 'allow',
        passphrase: OPERATOR_PASSPHRASE,
      }),
    });
    expect(badCsrf.status).toBe(403);

    // Deny redirects back with access_denied.
    const denyForm = new URLSearchParams({
      csrf,
      decision: 'deny',
      passphrase: OPERATOR_PASSPHRASE,
    });
    denyForm.append('scope', 'couchers:profiles');
    const deny = await http.fetch(new URL(interaction, baseUrl).toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: denyForm,
    });
    let location = deny.headers.get('location') ?? '';
    if (location.startsWith(baseUrl) || location.startsWith('/')) {
      const resume = await http.fetch(new URL(location, baseUrl).toString());
      location = resume.headers.get('location') ?? '';
    }
    expect(location).toContain('error=access_denied');
  }, 60_000);

  it('rejects non-https CIMD client_ids before any fetch (SSRF guard)', async () => {
    const authorizeUrl = `${baseUrl}/oauth/authorize?${new URLSearchParams({
      client_id: 'http://169.254.169.254/latest/meta-data',
      redirect_uri: 'http://127.0.0.1:8788/callback',
      response_type: 'code',
      scope: 'couchers:profiles',
      code_challenge: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ1234567890-_',
      code_challenge_method: 'S256',
      resource: `${baseUrl}/mcp`,
    }).toString()}`;
    const res = await fetch(authorizeUrl, { redirect: 'manual' });
    // The AS must reject the client_id without fetching it.
    expect([400, 302, 303]).toContain(res.status);
    const location = res.headers.get('location') ?? '';
    expect(location).not.toContain('169.254.169.254');
  });
});
