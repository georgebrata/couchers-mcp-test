#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createApp, resolveCredential } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './observability/logger.js';
import { startHttp } from './transports/http.js';
import { redirectConsoleToStderr, startStdio } from './transports/stdio.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

const USAGE = `${SERVER_NAME} ${SERVER_VERSION} — read-only MCP server for Couchers.org

Usage: couchers-mcp [--transport stdio|http] [--help] [--version]

Transports:
  stdio   Local JSON-RPC over stdin/stdout (default; Claude Desktop, Cursor, Grok CLI, Kimi Code)
  http    Remote Streamable HTTP with MCP OAuth 2.1 (ChatGPT, claude.ai, grok.com)

Key environment variables:
  COUCHERS_API_KEY            24-method read-only Couchers API key (or OS keychain entry)
  COUCHERS_GRPC_TARGET        gRPC target (default api.couchers.org:8443)
  COUCHERS_TOOLSETS           Comma-separated toolsets: profiles,inbox,events
  COUCHERS_ENABLE_MESSAGES    Enable private message-content tools (default false)
  COUCHERS_ENABLE_WRITES      Reserved for v2; write tools are never registered in v1
  MCP_OPERATOR_PASSPHRASE(_HASH)  Operator sign-in for the OAuth consent page (http)
  MCP_SERVER_TOKEN            Optional static bearer fallback for non-OAuth harnesses (http)

Note: every authenticated call can update your visible "last active" time on
Couchers (throttled to once per 5 minutes upstream). Avoid background polling.
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      transport: { type: 'string', default: 'stdio' },
      help: { type: 'boolean', default: false },
      version: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    process.stderr.write(USAGE);
    return;
  }
  if (values.version) {
    process.stderr.write(`${SERVER_NAME} ${SERVER_VERSION}\n`);
    return;
  }
  const transport = values.transport;
  if (transport !== 'stdio' && transport !== 'http') {
    throw new Error(`Unknown --transport ${JSON.stringify(transport)}; expected stdio or http`);
  }

  // stdout is reserved for JSON-RPC from the very first line of user code.
  redirectConsoleToStderr();

  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  if (config.enableWrites) {
    logger.warn('writes.unavailable', {
      reason: 'v2 write tools are not part of this read-only build; the flag has no effect',
    });
  }

  const credential = await resolveCredential();
  logger.info('credentials.resolved', { source: credential.kind });

  const app = createApp(config, logger, { credential });

  // Hard startup gate: refuse to serve an unrestricted API key (PDF §6.1).
  await app.verifyKeyScope();

  const handle = transport === 'stdio' ? startStdio(app) : await startHttp(app);
  logger.info('server.started', { transport });

  const shutdown = (signal: string) => {
    logger.info('server.stopping', { signal });
    void handle.close().then(() => process.exit(0));
    setTimeout(() => process.exit(1), 5_000).unref();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown startup error';
  process.stderr.write(`couchers-mcp: ${message}\n`);
  process.exit(1);
});
