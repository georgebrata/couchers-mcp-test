import { status } from '@grpc/grpc-js';
import { loadConfig } from './config.js';
import { resolveApiKey } from './credentials.js';
import { createLogger } from './logger.js';
import { activeMethods } from './security/allowlist.js';
import { createTransport } from './grpc/channel.js';
import { Gateway } from './grpc/gateway.js';
import { createServer } from './server.js';
import type { McpServer } from '@modelcontextprotocol/server';

type TransportFactory = typeof createTransport;

export async function createApp(
  source: NodeJS.ProcessEnv = process.env,
  transportFactory: TransportFactory = createTransport,
) {
  const config = loadConfig(source);
  const logger = createLogger(config.logLevel);
  const secret = await resolveApiKey(source, logger);
  const methods = activeMethods(config.enableMessages);
  const transport = transportFactory(config.grpcTarget, secret, methods, config.insecureLoopback);
  const scopeStatus = await transport.probe(5_000);
  if (scopeStatus !== status.PERMISSION_DENIED) {
    transport.close();
    throw new Error(
      scopeStatus === status.OK
        ? 'Read-only scope probe unexpectedly succeeded. Refusing to start with a key that may permit unapproved methods.'
        : `Read-only scope probe returned unexpected status ${String(scopeStatus)}. Refusing to start.`,
    );
  }
  const gateway = new Gateway(
    transport,
    methods,
    logger,
    config.callsPerMinute,
    config.aggregatePerMinute,
    config.maxConcurrent,
  );
  const access = { toolsets: config.toolsets, enableMessages: config.enableMessages };
  const createMcpServer = (): McpServer => createServer(gateway, access);
  logger.info('server.ready', { status: 'ok', transport: 'stdio' });
  return {
    createServer: createMcpServer,
    close: () => {
      transport.close();
    },
  };
}
