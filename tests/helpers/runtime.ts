import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import type { AppConfig } from '../../src/config.js';
import type { CouchersClients, GrpcRuntime } from '../../src/grpc/client.js';
import { loadAllowlist } from '../../src/security/allowlist.js';
import { setRuntimeForTests, type Runtime } from '../../src/runtime.js';

type Callback<T> = (error: Error | null, response: T) => void;

export function succeed<T>(response: T) {
  return (
    _request: unknown,
    _metadata: unknown,
    _options: unknown,
    callback: Callback<T>,
  ): void => {
    callback(null, response);
  };
}

export function fail(error: { code: number; details?: string; message?: string }) {
  return (
    _request: unknown,
    _metadata: unknown,
    _options: unknown,
    callback: Callback<never>,
  ): void => {
    callback(error as unknown as Error, undefined as never);
  };
}

export function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    apiKey: 'test-api-key',
    grpcTarget: 'localhost:1761',
    insecureLocalhost: true,
    tlsPinIsrg: false,
    toolsets: ['profiles', 'inbox', 'events'],
    enableMessages: false,
    enableWrites: false,
    keychainService: 'couchers-mcp',
    ratePerTool: 20,
    rateAggregate: 60,
    maxConcurrency: 3,
    host: '127.0.0.1',
    port: 8787,
    skipProbe: true,
    transport: 'stdio',
    publicUrl: 'http://127.0.0.1:8787',
    oauthIssuer: 'http://127.0.0.1:8787',
    ...overrides,
  };
}

export function installRuntime(clients: object, config: AppConfig = baseConfig()): Runtime {
  const grpc: GrpcRuntime = {
    clients: clients as CouchersClients,
    close: () => undefined,
  };
  const runtime: Runtime = {
    config,
    grpc,
    allowlist: loadAllowlist(config.enableMessages),
    rateLimiter: new RateLimiter({
      perToolPerMinute: config.ratePerTool,
      aggregatePerMinute: config.rateAggregate,
      maxConcurrency: config.maxConcurrency,
    }),
  };
  setRuntimeForTests(runtime);
  return runtime;
}
