import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createChannel } from '../../src/grpc/channel.js';
import { silentLogger } from '../../src/observability/logger.js';
import { runtimeAllowlist } from '../../src/security/allowlist.js';
import { Secret } from '../../src/security/redaction.js';
import { MAX_BODY_BYTES, startHttp } from '../../src/transports/http.js';
import { SCOPED_KEY, startFakeBackend, type FakeBackend } from '../fake-backend/server.js';
import { callTool, ERAS, testClient } from '../helpers/mcp.js';
import { memoryTransport } from '../helpers/harness.js';
import { startTestServer } from '../helpers/oauth.js';
import { rawRequest } from '../helpers/raw-http.js';

const TOKEN = 'Zx81kQ0pLmN4vB7cR2tY6wE9uI3oP5aS8dF1gH0jK_static';

describe('HTTP transport', () => {
  let backend: FakeBackend;
  let server: Awaited<ReturnType<typeof startTestServer>>;
  beforeAll(async () => {
    backend = await startFakeBackend();
    const transport = createChannel({
      target: backend.target,
      apiKey: new Secret(SCOPED_KEY),
      allowed: runtimeAllowlist(false),
      insecure: true,
      pinIsrg: false,
    });
    server = await startTestServer(
      { MCP_SERVER_TOKEN: TOKEN, MCP_ALLOWED_ORIGINS: 'inspector.example.com' },
      { transport },
    );
  });
  afterAll(async () => {
    await server.close();
    await backend.stop();
  });

  it.each(ERAS)('serves the %s era and never forwards client credentials', async (era) => {
    backend.calls.length = 0;
    const client = testClient(era);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.mcp), {
        requestInit: {
          headers: {
            authorization: `Bearer ${TOKEN}`,
            cookie: 'a=b',
            'x-couchers-real-ip': '1.2.3.4',
          },
        },
      }),
    );
    expect(client.getProtocolEra()).toBe(era);
    expect((await client.listTools()).tools).toHaveLength(19);
    const r = await callTool(client, 'couchers_ping');
    expect(r.body.data.user.username).toBe('alex');
    await client.close();
    const call = backend.calls[0];
    expect(call?.metadata.authorization).toBe(`Bearer ${SCOPED_KEY}`);
    expect(call?.metadata.cookie).toBeUndefined();
    expect(call?.metadata['x-couchers-real-ip']).toBeUndefined();
    expect(String(call?.metadata['user-agent'])).toMatch(/^couchers-mcp\//);
    expect(JSON.stringify(backend.calls)).not.toContain(TOKEN);
  });

  it('answers health probes without calling Couchers', async () => {
    backend.calls.length = 0;
    expect((await fetch(`${server.url}/healthz`)).status).toBe(200);
    expect(await (await fetch(`${server.url}/readyz`)).json()).toEqual({ status: 'ready' });
    expect(backend.calls).toHaveLength(0);
  });

  it('rejects forged Host and Origin headers', async () => {
    const host = await rawRequest(server.port, {
      path: '/mcp',
      headers: { host: 'evil.example.com' },
    });
    expect(host.status).toBe(403);
    for (const origin of ['https://evil.example.com', 'null']) {
      const res = await rawRequest(server.port, {
        path: '/mcp',
        method: 'POST',
        headers: { origin },
      });
      expect(res.status).toBe(403);
    }
  });

  it('answers CORS preflight for allowed origins', async () => {
    const res = await fetch(server.mcp, {
      method: 'OPTIONS',
      headers: { origin: 'https://inspector.example.com' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://inspector.example.com');
  });

  it('limits body size and rejects unknown routes', async () => {
    const big = 'x'.repeat(MAX_BODY_BYTES + 1);
    const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
    expect(
      (await rawRequest(server.port, { path: '/mcp', method: 'POST', headers, body: big })).status,
    ).toBe(413);
    expect(
      (
        await rawRequest(server.port, {
          path: '/mcp',
          method: 'POST',
          headers,
          body: big,
          chunked: true,
        })
      ).status,
    ).toBe(413);
    expect((await fetch(`${server.url}/nope`)).status).toBe(404);
    expect((await rawRequest(server.port, { path: '//evil.example.com/mcp' })).status).toBe(400);
  });

  it('rejects malformed MCP requests', async () => {
    const res = await fetch(server.mcp, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '1999-01-01',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(400);
  });
});

describe('HTTP lifecycle', () => {
  it('rate limits per client address', async () => {
    const server = await startTestServer({ MCP_HTTP_RATE_LIMIT: '10', MCP_TRUST_PROXY: 'true' });
    const get = (ip: string) =>
      rawRequest(server.port, { path: '/nope', headers: { 'x-forwarded-for': `9.9.9.9, ${ip}` } });
    for (let i = 0; i < 10; i++) expect((await get('1.1.1.1')).status).toBe(404);
    const limited = await get('1.1.1.1');
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect((await get('2.2.2.2')).status).toBe(404);
    await Promise.all([server.close(), server.close()]);
  });

  it('requires HTTP configuration', async () => {
    const app = await createApp(loadConfig({}), new Secret(SCOPED_KEY), silentLogger, {
      transport: memoryTransport(),
    });
    await expect(startHttp(app)).rejects.toThrow(/HTTP configuration/);
  });
});
