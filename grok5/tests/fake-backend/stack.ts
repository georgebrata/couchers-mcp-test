import { createApp } from '../../src/app.js';
import { hashPassphrase } from '../../src/auth/passphrase.js';
import { loadConfig, type Env } from '../../src/config.js';
import { createChannel } from '../../src/grpc/channel.js';
import { silentLogger, type Logger } from '../../src/observability/logger.js';
import { runtimeAllowlist } from '../../src/security/allowlist.js';
import { Secret } from '../../src/security/redaction.js';
import { startHttp } from '../../src/transports/http.js';
import { SCOPED_KEY, startFakeBackend } from './server.js';

export const DEV_TOKEN = 'dev-only-token-Qm7vX2pL9sK4wR8nT1yB6cH3jF5gD0zA';

/**
 * Runs the HTTP server against the fake backend. Production config refuses plaintext
 * gRPC in HTTP mode, so this harness injects the loopback channel directly.
 */
export async function startDevStack(options: {
  port: number;
  passphrase: string;
  env?: Env;
  logger?: Logger;
  unlimited?: boolean;
}) {
  const backend = await startFakeBackend();
  const config = loadConfig(
    {
      MCP_PORT: String(options.port),
      MCP_SERVER_TOKEN: DEV_TOKEN,
      MCP_OPERATOR_PASSPHRASE_HASH: await hashPassphrase(options.passphrase, {
        memory: 8192,
        passes: 1,
        parallelism: 1,
      }),
      ...options.env,
    },
    'http',
  );
  const key = new Secret(SCOPED_KEY);
  const app = await createApp(config, key, options.logger ?? silentLogger, {
    transport: createChannel({
      target: backend.target,
      apiKey: key,
      allowed: runtimeAllowlist(config.enableMessages),
      insecure: true,
      pinIsrg: false,
    }),
    ...(options.unlimited
      ? {
          limits: {
            perToolPerMinute: 1e9,
            aggregatePerMinute: 1e9,
            concurrency: 8,
            maxQueue: 100,
            ignoreUpstreamCeilings: true,
          },
        }
      : {}),
  });
  const server = await startHttp(app);
  return {
    backend,
    server,
    close: async () => {
      await server.close();
      await backend.stop();
    },
  };
}
