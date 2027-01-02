import { Console } from 'node:console';
import type { Transport } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { App } from '../app.js';

/** stdout belongs to JSON-RPC, so any stray console output from dependencies goes to stderr. */
export function redirectConsoleToStderr(): void {
  const stderr = new Console({ stdout: process.stderr, stderr: process.stderr });
  for (const method of ['log', 'info', 'debug', 'warn', 'error', 'trace', 'dir'] as const) {
    // eslint-disable-next-line no-console -- rerouting dependency output away from stdout
    console[method] = stderr[method].bind(stderr);
  }
}

export function startStdio(app: App, transport?: Transport): { close(): Promise<void> } {
  const handle = serveStdio(
    ({ era }) => {
      app.logger.debug('stdio.connected', { era, transport: 'stdio' });
      return app.createServer(app.access);
    },
    {
      legacy: 'serve',
      maxSubscriptions: 4,
      onerror: (error) => {
        app.logger.warn('stdio.error', { errorName: error.name });
      },
      ...(transport ? { transport } : {}),
    },
  );
  return {
    close: async () => {
      await handle.close();
      app.close();
    },
  };
}
