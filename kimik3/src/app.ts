import { randomBytes } from 'node:crypto';
import { type Config } from './config.js';
import { createChannel, type RpcTransport } from './grpc/channel.js';
import { createGateway, type RpcGateway } from './grpc/gateway.js';
import { RateLimiter } from './grpc/rate-limiter.js';
import { type Logger } from './observability/logger.js';
import { ALLOWED_SET } from './security/allowlist.js';
import { resolveApiKey, type CredentialSource } from './security/credentials.js';
import { createCursorCodec, type CursorCodec } from './security/cursor.js';
import { type Secret } from './security/redaction.js';
import { runScopeProbe } from './security/scope-probe.js';
import { createServerFactory, type ServerFactory } from './server.js';
import { type ToolRuntime } from './tools/define-tool.js';
import { accessFromToolsets, type Access } from './tools/toolsets.js';

export interface App {
  readonly config: Config;
  readonly logger: Logger;
  readonly access: Access;
  readonly gateway: RpcGateway;
  readonly createServer: ServerFactory;
  /** Runs the startup unrestricted-key probe; must succeed before serving. */
  verifyKeyScope(): Promise<void>;
  close(): void;
}

export interface AppDeps {
  /** Test hook: inject a fake transport instead of a real gRPC channel. */
  readonly transport?: RpcTransport;
  readonly credential?: CredentialSource;
  readonly cursorSecret?: string;
}

export function createApp(config: Config, logger: Logger, deps: AppDeps = {}): App {
  const credential = deps.credential;
  const limiter = new RateLimiter(config.rateLimits);
  const cursors: CursorCodec = createCursorCodec(
    deps.cursorSecret ?? config.cursorSecret ?? randomBytes(32).toString('base64url'),
  );

  let transport: RpcTransport;
  if (deps.transport) {
    transport = deps.transport;
  } else {
    if (!credential) {
      throw new Error('credentials are required when no transport is injected');
    }
    transport = createChannel({
      target: config.grpc.target,
      apiKey: credential.key,
      allowed: ALLOWED_SET,
      insecure: config.grpc.insecureLocalhost,
      pinIsrg: config.grpc.pinIsrg,
    });
  }

  const gateway = createGateway({
    transport,
    allowed: ALLOWED_SET,
    limiter,
    logger,
    retry: { timeoutMs: config.rateLimits.rpcTimeoutMs },
  });

  const runtime: ToolRuntime = { gateway, limiter, cursors, logger };
  const access = accessFromToolsets(config.toolsets, config.enableMessages);

  return {
    config,
    logger,
    access,
    gateway,
    createServer: createServerFactory(runtime),
    verifyKeyScope: async () => {
      await runScopeProbe(transport, logger, config.rateLimits.rpcTimeoutMs);
    },
    close: () => {
      transport.close();
    },
  };
}

/** Resolves the API key from env/keychain for production startup. */
export async function resolveCredential(): Promise<CredentialSource> {
  return resolveApiKey();
}

export type { Secret };
