import {
  loadConfig,
  warnUnknownCouchersEnv,
  type AppConfig,
  type TransportMode,
} from './config.js';
import { CouchersGateway } from './grpc/gateway.js';
import { readKeychain } from './keychain.js';
import { createLogger, type Logger } from './logger.js';
import { createCouchersServer } from './server.js';

export interface Runtime {
  readonly config: AppConfig;
  readonly gateway: CouchersGateway;
  readonly logger: Logger;
}

export const createRuntime = async (transport: TransportMode): Promise<Runtime> => {
  const logger = createLogger();
  warnUnknownCouchersEnv(process.env, (message) => {
    logger.warn({ event: 'unknown_env', detail: message });
  });
  const config = await loadConfig(process.env, transport, readKeychain);
  if (config.enableMessages) {
    logger.warn({
      event: 'messages_enabled',
      detail: 'Message text will be sent to your AI provider.',
    });
  }
  const gateway = new CouchersGateway({
    target: config.grpcTarget,
    insecureLocalhost: config.insecureLocalhost,
    tlsRoots: config.tlsRoots,
    apiKey: config.apiKey,
    keyCheck: config.keyCheck,
    logger,
  });
  await gateway.start();
  return { config, gateway, logger };
};

export const serverFromRuntime = (runtime: Runtime, scopes?: readonly string[]) =>
  createCouchersServer({
    gateway: runtime.gateway,
    toolsets: runtime.config.toolsets,
    enableMessages: runtime.config.enableMessages,
    ...(scopes === undefined ? {} : { scopes }),
  });
