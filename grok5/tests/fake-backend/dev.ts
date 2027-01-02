// Local playground: `npm run dev:fake`. Serves fake Couchers data over gRPC and MCP HTTP.
import { randomBytes } from 'node:crypto';
import { createLogger } from '../../src/observability/logger.js';
import { SCOPED_KEY, startFakeBackend } from './server.js';
import { DEV_TOKEN, startDevStack } from './stack.js';

const grpcPort = Number(process.env.FAKE_GRPC_PORT ?? 1761);
const httpPort = Number(process.env.MCP_PORT ?? 8787);
const passphrase = process.env.DEV_PASSPHRASE ?? randomBytes(12).toString('base64url');
// Set MCP_PUBLIC_URL to try cloud clients through a tunnel. The well-known token is replaced.
const publicUrl = process.env.MCP_PUBLIC_URL;
const token = publicUrl ? randomBytes(32).toString('base64url') : DEV_TOKEN;

const backend = await startFakeBackend({ port: grpcPort });
const stack = await startDevStack({
  port: httpPort,
  passphrase,
  logger: createLogger({ level: 'info' }),
  env: {
    MCP_ALLOWED_ORIGINS: 'localhost,127.0.0.1',
    MCP_SERVER_TOKEN: token,
    ...(publicUrl ? { MCP_PUBLIC_URL: publicUrl, MCP_TRUST_PROXY: 'true' } : {}),
    COUCHERS_ENABLE_MESSAGES: process.env.COUCHERS_ENABLE_MESSAGES ?? 'false',
  },
});

process.stdout.write(`
Fake Couchers backend is running. All data is fictional.

stdio:
  COUCHERS_GRPC_TARGET=${backend.target} COUCHERS_INSECURE_LOCALHOST=true \\
  COUCHERS_API_KEY=${SCOPED_KEY} node dist/index.js

HTTP:        ${stack.server.url}/mcp
Passphrase:  ${passphrase}
Bearer:      ${token}

Press Ctrl+C to stop.
`);

process.once('SIGINT', () => {
  void Promise.all([stack.close(), backend.stop()]).then(() => process.exit(0));
});
