import { serve } from '@hono/node-server';
import { createMcpHonoApp } from '@modelcontextprotocol/hono';
import {
  createMcpHandler,
  oauthMetadataResponse,
  type OAuthMetadata,
} from '@modelcontextprotocol/server';
import type { Context } from 'hono';
import { authorizationServerMetadata, handleAuthorize, handleLogin, handleRegister, handleToken } from '../auth/oauth-as.js';
import { createResourceGate } from '../auth/oauth-rs.js';
import type { AppConfig } from '../config.js';
import { logger } from '../log.js';
import { createServer } from '../server/create-server.js';

export async function startHttp(config: AppConfig): Promise<void> {
  if (!config.publicUrl) {
    throw new Error('COUCHERS_MCP_PUBLIC_URL is required');
  }
  const publicUrl = new URL(config.publicUrl);
  const allowedHosts = [publicUrl.hostname, 'localhost', '127.0.0.1'];
  const app = createMcpHonoApp({
    host: config.host,
    allowedHosts,
  });
  const handler = createMcpHandler(() => createServer());
  const gate = createResourceGate(config);
  const oauthMetadata = authorizationServerMetadata(config) as unknown as OAuthMetadata;

  app.get('/healthz', (c) => c.json({ ok: true }));
  app.get('/oauth/authorize', (c) => handleAuthorize(c.req.raw));
  app.post('/oauth/login', (c) => handleLogin(c.req.raw, config));
  app.post('/oauth/token', (c) => handleToken(c.req.raw, config));
  app.post('/oauth/register', (c) => handleRegister(c.req.raw));

  app.all('/mcp', async (c: Context) => {
    const auth = await gate(c.req.raw);
    if (auth instanceof Response) {
      return auth;
    }
    return handler.fetch(c.req.raw, { authInfo: auth, parsedBody: c.get('parsedBody') });
  });

  app.all('*', async (c) => {
    const metadata = oauthMetadataResponse(c.req.raw, {
      oauthMetadata,
      resourceServerUrl: new URL(`${config.publicUrl}/mcp`),
      scopesSupported: ['mcp'],
      resourceName: 'couchers-mcp',
      dangerouslyAllowInsecureIssuerUrl: publicUrl.protocol !== 'https:',
    });
    if (metadata) {
      return metadata;
    }
    return c.notFound();
  });

  serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    logger.info({ host: info.address, port: info.port }, 'starting couchers-mcp HTTP transport');
  });
}
