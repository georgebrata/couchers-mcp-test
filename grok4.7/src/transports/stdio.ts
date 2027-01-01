import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { logger } from '../log.js';
import { createServer } from '../server/create-server.js';

export async function startStdio(): Promise<void> {
  logger.info('starting couchers-mcp on stdio');
  serveStdio(() => createServer(), {
    onerror: (error) => {
      logger.error({ err: error.message }, 'stdio transport error');
    },
  });
}
