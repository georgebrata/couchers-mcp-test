import type { AppConfig } from './config.js';
import { createChannel, type RpcTransport } from './grpc/channel.js';
import { createGateway } from './grpc/gateway.js';
import { RateLimiter, type RateLimiterOptions } from './grpc/rate-limiter.js';
import type { RetryPolicy } from './grpc/retry.js';
import type { Logger } from './observability/logger.js';
import { createTelemetry, type Telemetry } from './observability/telemetry.js';
import { runtimeAllowlist } from './security/allowlist.js';
import { CursorCodec } from './security/cursor.js';
import type { Secret } from './security/redaction.js';
import { verifyKeyScope } from './security/scope-probe.js';
import { createServerFactory, type ServerFactory } from './server.js';
import { ALL_TOOLS } from './tools/registry.js';
import { normalizeAccess, selectTools, type Access } from './tools/toolsets.js';

export const MESSAGES_NOTICE =
  'Private message access is enabled. Message contents, including text written by other members, will be sent to the AI provider you connect.';

export interface App {
  readonly config: AppConfig;
  readonly access: Access;
  readonly createServer: ServerFactory;
  readonly logger: Logger;
  close(): void;
}

export interface AppOverrides {
  transport?: RpcTransport;
  retry?: Partial<RetryPolicy>;
  limits?: Partial<RateLimiterOptions>;
  telemetry?: Telemetry;
}

/** Verifies the key scope and assembles the process-wide services. */
export async function createApp(
  config: AppConfig,
  apiKey: Secret,
  logger: Logger,
  overrides: AppOverrides = {},
): Promise<App> {
  const access = normalizeAccess(config.toolsets, config.enableMessages);
  const allowed = runtimeAllowlist(access.messages);
  const transport =
    overrides.transport ??
    createChannel({
      target: config.grpcTarget,
      apiKey,
      allowed,
      insecure: config.insecure,
      pinIsrg: config.pinIsrg,
    });
  try {
    await verifyKeyScope(transport, overrides.retry);
  } catch (error) {
    transport.close();
    throw error;
  }
  logger.info('scope_probe.passed');
  if (access.messages) logger.warn('messages.enabled', { reason: MESSAGES_NOTICE });

  const limiter = new RateLimiter({ ...config.limits, ...overrides.limits });
  const telemetry = overrides.telemetry ?? createTelemetry();
  const gateway = createGateway({
    transport,
    allowed,
    limiter,
    logger,
    telemetry,
    ...(overrides.retry ? { retry: overrides.retry } : {}),
  });
  logger.info('app.ready', {
    transport: config.transport,
    toolCount: selectTools(ALL_TOOLS, access).length,
  });
  return {
    config,
    access,
    logger,
    createServer: createServerFactory({
      gateway,
      limiter,
      cursors: CursorCodec.fromSecret(apiKey),
      logger,
      telemetry,
    }),
    close: () => {
      transport.close();
    },
  };
}
