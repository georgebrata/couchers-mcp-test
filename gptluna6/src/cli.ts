import { createApp } from './app.js';
import { redirectConsoleToStderr, serve } from './transports/stdio.js';

const VERSION = '0.1.0';

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (command === '--help' || command === '-h') {
    process.stdout.write(
      'Usage: couchers-mcp [--help|--version]\n\nRead-only Couchers MCP over stdio. Configure COUCHERS_API_KEY or COUCHERS_API_KEY_FILE.\n',
    );
    return;
  }
  redirectConsoleToStderr();
  const app = await createApp();
  const handle = serve(app.createServer, app.close);
  const stop = async () => {
    await handle.close();
    process.exitCode = 0;
  };
  process.once('SIGINT', () => {
    void stop();
  });
  process.once('SIGTERM', () => {
    void stop();
  });
}

main().catch((error: unknown) => {
  const name = error instanceof Error ? error.name : 'Error';
  process.stderr.write(
    `couchers-mcp startup failed (${name}). Check local configuration and credential permissions.\n`,
  );
  process.exitCode = 1;
});
