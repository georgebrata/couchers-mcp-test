import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import { nullLogger } from '../../src/observability/logger.js';
import { createCursorCodec } from '../../src/security/cursor.js';
import { createServerFactory, SERVER_INSTRUCTIONS } from '../../src/server.js';
import { type ToolRuntime } from '../../src/tools/define-tool.js';
import { accessFromToolsets, fullAccess } from '../../src/tools/toolsets.js';
import { stubGateway } from '../helpers/gateway.js';
import { connectInProcess, ERAS } from '../helpers/mcp.js';

function factory() {
  const runtime: ToolRuntime = {
    gateway: stubGateway({}),
    limiter: new RateLimiter({
      perToolPerMinute: 100,
      aggregatePerMinute: 100,
      maxConcurrency: 3,
      rpcTimeoutMs: 1000,
    }),
    cursors: createCursorCodec('surface-test'),
    logger: nullLogger,
  };
  return createServerFactory(runtime);
}

describe('MCP surface contract', () => {
  it.each(ERAS)('lists 19 tools by default in the %s era', async (era) => {
    const { client, close } = await connectInProcess(() => factory()(fullAccess(false)), era);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(19);
    await close();
  });

  it('lists all 22 tools when message content is enabled', async () => {
    const { client, close } = await connectInProcess(() => factory()(fullAccess(true)));
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(22);
    await close();
  });

  it('narrows the catalog per toolset', async () => {
    const { client, close } = await connectInProcess(() =>
      factory()(accessFromToolsets(['events'], false)),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'couchers_get_event',
      'couchers_list_communities',
      'couchers_list_public_trips',
      'couchers_search_events',
    ]);
    await close();
  });

  it('advertises read-only annotations and object input schemas on every tool', async () => {
    const { client, close } = await connectInProcess(() => factory()(fullAccess(true)));
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
      expect(tool.annotations?.idempotentHint, tool.name).toBe(true);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(true);
      expect(tool.inputSchema.type, tool.name).toBe('object');
      expect(tool.name).toMatch(/^couchers_[a-z_]+$/);
    }
    await close();
  });

  it('ships a stable tool name catalog', async () => {
    const { client, close } = await connectInProcess(() => factory()(fullAccess(true)));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toMatchSnapshot();
    await close();
  });

  it('warns about untrusted member data in the server instructions', () => {
    expect(SERVER_INSTRUCTIONS).toContain('untrusted data');
    expect(SERVER_INSTRUCTIONS).toContain('last active');
  });
});
