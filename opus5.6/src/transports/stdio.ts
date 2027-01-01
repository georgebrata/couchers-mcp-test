import { serveStdio, type StdioServerHandle } from '@modelcontextprotocol/server/stdio';
import { createRuntime, serverFromRuntime, type Runtime } from '../runtime.js';

export interface StdioSession {
  readonly handle: StdioServerHandle;
  readonly runtime: Runtime;
}

export const startStdio = async (): Promise<StdioSession> => {
  // stdout is reserved for JSON-RPC; console.log would corrupt the stream.
  // eslint-disable-next-line no-console
  console.log = (...args: unknown[]) => {
    process.stderr.write(`${args.map(String).join(' ')}\n`);
  };
  const runtime = await createRuntime('stdio');
  const handle = serveStdio(() => serverFromRuntime(runtime));
  return { handle, runtime };
};

export const stopStdio = async (session: StdioSession): Promise<void> => {
  await session.handle.close();
  session.runtime.gateway.close();
};
