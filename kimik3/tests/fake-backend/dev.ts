// Starts the fake backend plus the couchers-mcp HTTP transport for local development.
// Usage: npm run dev:fake
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/observability/logger.js';
import { Secret } from '../../src/security/redaction.js';
import { startHttp } from '../../src/transports/http.js';
import { SCOPED_KEY, startFakeBackend } from './server.js';

export const DEV_TOKEN = 'dev-static-token-0123456789abcdef';

const backend = await startFakeBackend();
const port = Number(process.env['PORT'] ?? 3000);
const baseUrl = `http://127.0.0.1:${port}`;

const config = loadConfig({
  COUCHERS_GRPC_TARGET: backend.target,
  COUCHERS_INSECURE_LOCALHOST: 'true',
  COUCHERS_HTTP_PORT: String(port),
  COUCHERS_PUBLIC_URL: baseUrl,
  MCP_SERVER_TOKEN: DEV_TOKEN,
  MCP_OPERATOR_PASSPHRASE: 'dev-passphrase',
  COUCHERS_LOG_LEVEL: 'debug',
});

const logger = createLogger('debug');
const app = createApp(config, logger, {
  credential: { kind: 'env', key: Secret.of(SCOPED_KEY)! },
});
await app.verifyKeyScope();
const handle = await startHttp(app);
logger.info('dev.ready', {
  mcp: `${baseUrl}/mcp`,
  staticToken: DEV_TOKEN,
  passphrase: 'dev-passphrase',
});

process.once('SIGINT', () => {
  void handle.close().then(() => backend.stop().then(() => process.exit(0)));
});
