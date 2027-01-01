import { createServer } from 'node:http';
import { createMcpHandler } from '@modelcontextprotocol/server';
import {
  getOAuthProtectedResourceMetadataUrl,
  requireBearerAuth,
} from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import express from 'express';
import { handleInteraction } from '../auth/interactions.js';
import { LoginLimiter } from '../auth/operator.js';
import { createProvider } from '../auth/provider.js';
import { OauthStore } from '../auth/store.js';
import { createTokenVerifier } from '../auth/verifier.js';
import { createRuntime, serverFromRuntime } from '../runtime.js';

const registrations = new Map<string, number[]>();

const allowRegistration = (address: string, stored: number): boolean => {
  if (stored >= 100) {
    return false;
  }
  const now = Date.now();
  const recent = (registrations.get(address) ?? []).filter((stamp) => now - stamp < 60 * 60 * 1000);
  if (recent.length >= 10) {
    return false;
  }
  recent.push(now);
  registrations.set(address, recent);
  return true;
};

export const createHttpApp = async () => {
  if (process.env['NODE_USE_ENV_PROXY'] === '1') {
    throw new Error('Refusing to start: NODE_USE_ENV_PROXY disables CIMD SSRF protections.');
  }
  const runtime = await createRuntime('http');
  const { config, logger } = runtime;
  if (config.publicUrl === undefined || config.operatorPasswordHash === undefined) {
    throw new Error('HTTP mode requires COUCHERS_PUBLIC_URL and COUCHERS_OPERATOR_PASSWORD_HASH');
  }
  const store = new OauthStore(config.oauthDb);
  const bundle = createProvider(config, store);
  const limiter = new LoginLimiter();
  const verifier = createTokenVerifier({
    provider: bundle.provider,
    resource: bundle.resource,
    staticToken: config.staticToken,
    couchersKey: config.apiKey,
    logger,
  });

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy === 'loopback') {
    app.set('trust proxy', 'loopback');
  }

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });

  const allowedHosts = new Set([
    new URL(config.publicUrl).hostname,
    config.httpHost,
    'localhost',
    '127.0.0.1',
  ]);
  app.use((req, res, next) => {
    const host = (req.headers.host ?? '').split(':')[0] ?? '';
    if (!allowedHosts.has(host)) {
      res.status(403).json({ error: 'invalid_host' });
      return;
    }
    next();
  });

  app.use((req, res, next) => {
    if (req.path === '/oauth/reg' && req.method === 'POST') {
      if (!allowRegistration(req.ip ?? 'unknown', store.countClients())) {
        res.status(429).json({ error: 'rate_limited' });
        return;
      }
    }
    next();
  });

  const providerCallback = bundle.provider.callback();
  app.use((req, res, next) => {
    if (
      req.path.startsWith('/oauth/') ||
      req.path === '/.well-known/openid-configuration' ||
      req.path === '/.well-known/oauth-authorization-server'
    ) {
      void providerCallback(req, res);
      return;
    }
    next();
  });

  app.use(express.urlencoded({ extended: false }));
  app.all('/interaction/:uid', (req, res, next) => {
    void handleInteraction(req, res, {
      provider: bundle.provider,
      passwordHash: config.operatorPasswordHash ?? '',
      enableMessages: config.enableMessages,
      publicOrigin: bundle.origin,
      limiter,
    }).catch(next);
  });

  const metadata = {
    resource: bundle.resource,
    authorization_servers: [bundle.issuer],
    bearer_methods_supported: ['header'],
    scopes_supported: ['couchers:profiles', 'couchers:inbox', 'couchers:events'].concat(
      config.enableMessages ? ['couchers:messages'] : [],
    ),
  };
  app.get('/.well-known/oauth-protected-resource', (_req, res) => {
    res.json(metadata);
  });
  app.get('/.well-known/oauth-protected-resource/mcp', (_req, res) => {
    res.json(metadata);
  });

  const mcpHandler = createMcpHandler(
    (ctx) =>
      serverFromRuntime(
        runtime,
        ctx.authInfo?.scopes ?? ['couchers:profiles', 'couchers:inbox', 'couchers:events'],
      ),
    { legacy: 'stateless', maxRequestBodySize: 256 * 1024 },
  );
  const nodeHandler = toNodeHandler(mcpHandler);
  const bearer = requireBearerAuth({
    verifier,
    expectedResource: new URL(bundle.resource),
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(bundle.resource)),
  });

  app.all('/mcp', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      const allowed = new Set([bundle.origin, ...config.allowedOrigins]);
      if (!allowed.has(origin)) {
        res.status(403).json({ error: 'invalid_origin' });
        return;
      }
    }
    next();
  });
  app.all('/mcp', express.json({ limit: '256kb' }), bearer, (req, res) => {
    void nodeHandler(req, res, req.body);
  });

  const purge = setInterval(() => store.purgeExpired(), 60 * 60 * 1000);
  purge.unref();

  return {
    app,
    runtime,
    store,
    close: () => {
      clearInterval(purge);
      runtime.gateway.close();
      store.close();
    },
  };
};

export const startHttp = async (): Promise<{ close: () => void }> => {
  const created = await createHttpApp();
  const server = createServer(created.app);
  await new Promise<void>((resolve) => {
    server.listen(created.runtime.config.httpPort, created.runtime.config.httpHost, () =>
      resolve(),
    );
  });
  created.runtime.logger.info({
    event: 'http_listen',
    detail: `${created.runtime.config.httpHost}:${created.runtime.config.httpPort}`,
  });
  return {
    close: () => {
      server.close();
      created.close();
    },
  };
};
