import { once } from 'node:events';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostHeaderValidation, originValidation, toNodeHandler } from '@modelcontextprotocol/node';
import {
  createMcpHandler,
  localhostAllowedHostnames,
  requireBearerAuth,
  type AuthInfo,
} from '@modelcontextprotocol/server';
import type { App } from '../app.js';
import { createAuthServer, type AuthOverrides } from '../auth/oauth.js';
import { WindowLimiter } from '../auth/passphrase.js';
import { isLoopbackHost, parseToolsets, type Toolset } from '../config.js';
import { errorFields } from '../observability/logger.js';
import { accessFromScopes, intersectAccess, normalizeAccess } from '../tools/toolsets.js';
import { clientIp, sendJson } from './http-util.js';

export const MAX_BODY_BYTES = 256 * 1024;

export interface HttpHandle {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

export interface HttpOverrides extends AuthOverrides {
  drainTimeoutMs?: number;
}

const rpcError = (message: string) => ({
  jsonrpc: '2.0',
  error: { code: -32000, message },
  id: null,
});

async function relay(from: Response, res: ServerResponse): Promise<void> {
  const body = Buffer.from(await from.arrayBuffer());
  res.writeHead(from.status, {
    ...Object.fromEntries(from.headers),
    'content-length': body.length,
  });
  res.end(body);
}

export async function startHttp(app: App, overrides: HttpOverrides = {}): Promise<HttpHandle> {
  const config = app.config.http;
  if (!config) throw new Error('HTTP configuration is missing');
  const { logger } = app;
  const auth = createAuthServer(config, app.access, logger, overrides);
  let ready = false;

  const publicHost = new URL(config.publicUrl).hostname;
  const hosts = isLoopbackHost(publicHost) ? localhostAllowedHostnames() : [publicHost];
  const checkHost = hostHeaderValidation(hosts);
  const checkOrigin = originValidation([...hosts, ...config.allowedOrigins]);
  const limiter = new WindowLimiter(config.requestsPerMinute, 60_000);
  const gate = requireBearerAuth({
    verifier: auth.verifier,
    resourceMetadataUrl: auth.resourceMetadataUrl,
    expectedResource: new URL(auth.resource),
  });

  const onerror = (error: Error) => {
    logger.warn('mcp.error', { errorName: error.name });
  };
  const handler = createMcpHandler(
    ({ authInfo, requestInfo }) => {
      let access = intersectAccess(app.access, accessFromScopes(authInfo?.scopes ?? []));
      const requested = requestInfo && new URL(requestInfo.url).searchParams.get('toolsets');
      if (requested) {
        access = intersectAccess(access, normalizeAccess(parseToolsets(requested) ?? [], true));
      }
      return app.createServer(access);
    },
    {
      legacy: 'stateless',
      maxRequestBodySize: MAX_BODY_BYTES,
      maxSubscriptions: 16,
      onerror,
      logger: {
        warn: () => {
          logger.warn('mcp.sdk_warning');
        },
      },
    },
  );
  const serveMcp = toNodeHandler(handler, { onerror, maxRequestBodySize: MAX_BODY_BYTES });

  const applyCors = (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    if (!origin) return;
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
    res.setHeader('access-control-allow-methods', 'POST, GET, DELETE, OPTIONS');
    res.setHeader(
      'access-control-allow-headers',
      'authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id',
    );
    res.setHeader('access-control-expose-headers', 'www-authenticate, mcp-session-id');
  };

  const route = async (req: IncomingMessage, res: ServerResponse) => {
    if (!checkHost(req, res)) return;
    const raw = String(req.url);
    const url =
      raw.startsWith('/') && !raw.startsWith('//') ? URL.parse(raw, config.publicUrl) : null;
    if (!url) {
      sendJson(res, 400, { error: 'invalid_request' });
      return;
    }
    const isMcp = url.pathname === '/mcp';
    if (isMcp) {
      if (!checkOrigin(req, res)) return;
      applyCors(req, res);
      if (req.method === 'OPTIONS') {
        res.writeHead(204).end();
        return;
      }
    }
    const ip = clientIp(req, config.trustProxy);
    if (!limiter.take(ip)) {
      sendJson(res, 429, rpcError('Too many requests'), {
        'retry-after': String(limiter.retryAfter(ip)),
      });
      return;
    }
    if (!isMcp) {
      if (!(await auth.handle(req, res, url))) sendJson(res, 404, { error: 'not_found' });
      return;
    }
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
      sendJson(res, 413, rpcError('Request body too large'), { connection: 'close' });
      return;
    }

    const headers = new Headers();
    if (req.headers.authorization) headers.set('authorization', req.headers.authorization);
    const result = await gate(new Request(auth.resource, { headers }));
    if (result instanceof Response) {
      await relay(result, res);
      return;
    }

    const requested = url.searchParams.get('toolsets');
    if (requested !== null) {
      const toolsets: Toolset[] | undefined = parseToolsets(requested);
      if (!toolsets) {
        sendJson(res, 400, rpcError('Invalid toolsets parameter'));
        return;
      }
    }
    // Credentials stop here; the MCP layer only sees the verified identity.
    delete req.headers.authorization;
    delete req.headers.cookie;
    res.setHeader('cache-control', 'no-store');
    await serveMcp(
      Object.assign(req, { auth: result satisfies AuthInfo }) as Parameters<typeof serveMcp>[0],
      res,
    );
  };
  const server = http.createServer(
    { requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 16 * 1024 },
    (req, res) => {
      const path = String(req.url).split('?')[0];
      // Probes carry no data and are exempt from the Host check for orchestrators.
      if (path === '/healthz') {
        sendJson(res, 200, { status: 'ok' });
        return;
      }
      if (path === '/readyz') {
        sendJson(res, ready ? 200 : 503, { status: ready ? 'ready' : 'unavailable' });
        return;
      }
      route(req, res).catch((error: unknown) => {
        logger.error('http.error', errorFields(error));
        if (res.headersSent) res.destroy();
        else sendJson(res, 500, { error: 'server_error' });
      });
    },
  );
  server.keepAliveTimeout = 65_000;
  server.listen(config.port, config.host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  ready = true;
  logger.info('http.listening', { transport: 'http', listenAddress: auth.resource });

  let closing: Promise<void> | undefined;
  return {
    url: config.publicUrl,
    port,
    close: () =>
      (closing ??= (async () => {
        ready = false;
        const closed = new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        });
        server.closeIdleConnections();
        const timer = setTimeout(() => {
          server.closeAllConnections();
        }, overrides.drainTimeoutMs ?? 10_000);
        await closed;
        clearTimeout(timer);
        await handler.close();
        auth.close();
        app.close();
      })()),
  };
}
