import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { McpServer } from '@modelcontextprotocol/server';
import { Console } from 'node:console';

export function redirectConsoleToStderr(): void {
  const stderr = new Console({ stdout: process.stderr, stderr: process.stderr });
  for (const method of ['log', 'info', 'debug', 'warn', 'error', 'trace', 'dir'] as const) {
    console[method] = stderr[method].bind(stderr);
  }
}

export function serve(
  serverFactory: () => McpServer,
  close: () => void,
): { close: () => Promise<void> } {
  const handle = serveStdio(() => serverFactory(), {
    legacy: 'serve',
    onerror: (error) => {
      console.error(`couchers-mcp transport error: ${error.name}`);
    },
  });
  return {
    close: async () => {
      await handle.close();
      close();
    },
  };
}
