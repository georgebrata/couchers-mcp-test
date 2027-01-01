import { McpServer } from '@modelcontextprotocol/server';
import { getRuntime } from '../runtime.js';
import { registerTools } from '../tools/registry.js';
import { PACKAGE_NAME, PACKAGE_VERSION } from '../version.js';

export function createServer(): McpServer {
  const runtime = getRuntime();
  const server = new McpServer(
    { name: PACKAGE_NAME, version: PACKAGE_VERSION },
    {
      capabilities: {
        tools: {},
      },
    },
  );
  registerTools(server, runtime.config);
  return server;
}
