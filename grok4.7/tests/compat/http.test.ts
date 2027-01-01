import { afterEach, describe, expect, it } from 'vitest';
import { createMcpHonoApp } from '@modelcontextprotocol/hono';
import { createMcpHandler, oauthMetadataResponse, type OAuthMetadata } from '@modelcontextprotocol/server';
import { authorizationServerMetadata } from '../../src/auth/oauth-as.js';
import { createResourceGate } from '../../src/auth/oauth-rs.js';
import { createServer } from '../../src/server/create-server.js';
import { setRuntimeForTests } from '../../src/runtime.js';
import { baseConfig, installRuntime, succeed } from '../helpers/runtime.js';

afterEach(() => {
  setRuntimeForTests(undefined);
});

describe('HTTP compatibility', () => {
  it('returns 401 with resource metadata when unauthenticated', async () => {
    const config = baseConfig({ transport: 'http', skipProbe: true });
    installRuntime({}, config);
    const gate = createResourceGate(config);
    const response = await gate(new Request('http://127.0.0.1:8787/mcp', { method: 'POST' }));
    expect(response).toBeInstanceOf(Response);
    const denied = response as Response;
    expect(denied.status).toBe(401);
    expect(denied.headers.get('www-authenticate') ?? '').toMatch(/resource_metadata/);
  });

  it('serves OAuth discovery documents', () => {
    const config = baseConfig({ transport: 'http' });
    const metadata = oauthMetadataResponse(
      new Request('http://127.0.0.1:8787/.well-known/oauth-protected-resource/mcp'),
      {
        oauthMetadata: authorizationServerMetadata(config) as unknown as OAuthMetadata,
        resourceServerUrl: new URL('http://127.0.0.1:8787/mcp'),
        dangerouslyAllowInsecureIssuerUrl: true,
      },
    );
    expect(metadata?.status).toBe(200);
  });

  it('rejects forged Host headers on localhost binds', async () => {
    const app = createMcpHonoApp({ host: '127.0.0.1' });
    const handler = createMcpHandler(() => {
      installRuntime({
        api: {
          ping: succeed({
            user: { username: 'ada' },
            unseenMessageCount: 0,
            unseenSentHostRequestCount: 0,
            unseenReceivedHostRequestCount: 0,
            pendingFriendRequestCount: 0,
            unseenNotificationCount: 0,
            unseenHostingHostRequestCount: 0,
            unseenSurfingHostRequestCount: 0,
            unseenPublicTripOfferCount: 0,
          }),
        },
      });
      return createServer();
    });
    app.all('/mcp', (c) => handler.fetch(c.req.raw));
    const response = await app.fetch(
      new Request('http://evil.example/mcp', {
        method: 'POST',
        headers: {
          host: 'evil.example',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );
    expect(response.status).toBe(403);
  });
});
