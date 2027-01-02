import { createApp, type App } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config.js';
import { type CallOptions, type RpcTransport } from '../../src/grpc/channel.js';
import { GrpcStatus } from '../../src/grpc/errors.js';
import { nullLogger } from '../../src/observability/logger.js';
import { Secret } from '../../src/security/redaction.js';
import { SCOPED_KEY } from '../fake-backend/server.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = any;

export const TEST_KEY = SCOPED_KEY;

export function testConfig(extra: NodeJS.ProcessEnv = {}): Config {
  return loadConfig({
    COUCHERS_API_KEY: TEST_KEY,
    COUCHERS_GRPC_TARGET: '127.0.0.1:1761',
    COUCHERS_INSECURE_LOCALHOST: 'true',
    ...extra,
  });
}

/** A scripted transport: maps method paths to responses or RpcError-throwing handlers. */
export function stubTransport(
  responses: Record<string, unknown>,
  probeCode = GrpcStatus.PERMISSION_DENIED,
): RpcTransport & { calls: { method: string; request: unknown }[] } {
  const calls: { method: string; request: unknown }[] = [];
  return {
    calls,
    async unary(path, _serialize, deserialize, request, _options: CallOptions) {
      calls.push({ method: path, request });
      const entry = responses[path];
      if (entry === undefined) throw new Error(`no stub for ${path}`);
      const value =
        typeof entry === 'function' ? (entry as (req: unknown) => unknown)(request) : entry;
      if (value instanceof Error) throw value;
      // Round-trip through the real deserializer is not needed: stubs return decoded shapes.
      return value as Awaited<ReturnType<typeof deserialize>>;
    },
    async probe() {
      return probeCode;
    },
    close() {
      // no-op
    },
  };
}

export function testApp(transport: RpcTransport, env: NodeJS.ProcessEnv = {}): App {
  const config = testConfig(env);
  return createApp(config, nullLogger, {
    transport,
    credential: { kind: 'env', key: Secret.of(TEST_KEY)! },
    cursorSecret: 'test-cursor-secret',
  });
}
