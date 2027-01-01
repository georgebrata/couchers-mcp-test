import type { AppConfig } from './config.js';
import { createGrpcRuntime, type GrpcRuntime } from './grpc/client.js';
import { RateLimiter } from './grpc/rate-limiter.js';
import { loadAllowlist } from './security/allowlist.js';
import { probeUnrestrictedKey } from './security/scope-probe.js';
import { logger } from './log.js';

export interface Runtime {
  config: AppConfig;
  grpc: GrpcRuntime;
  allowlist: ReadonlySet<string>;
  rateLimiter: RateLimiter;
}

let current: Runtime | undefined;

export function getRuntime(): Runtime {
  if (!current) {
    throw new Error('Runtime has not been initialized');
  }
  return current;
}

export function setRuntimeForTests(runtime: Runtime | undefined): void {
  current = runtime;
}

export async function initRuntime(config: AppConfig): Promise<Runtime> {
  const grpc = createGrpcRuntime(config);
  const allowlist = loadAllowlist(config.enableMessages);
  const rateLimiter = new RateLimiter({
    perToolPerMinute: config.ratePerTool,
    aggregatePerMinute: config.rateAggregate,
    maxConcurrency: config.maxConcurrency,
  });
  if (!config.skipProbe) {
    await probeUnrestrictedKey({
      clients: grpc.clients,
      apiKey: config.apiKey,
      allowlist,
      rateLimiter,
    });
  }
  if (config.enableMessages) {
    logger.warn(
      'COUCHERS_ENABLE_MESSAGES=true: private message contents will be sent to the configured AI provider.',
    );
  }
  current = { config, grpc, allowlist, rateLimiter };
  return current;
}

export function shutdownRuntime(): void {
  current?.grpc.close();
  current = undefined;
}
