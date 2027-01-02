import { describe, expect, it } from 'vitest';
import { createServerFactory } from '../../src/server.js';
import { ALL_TOOLS } from '../../src/tools/registry.js';
import { normalizeAccess } from '../../src/tools/toolsets.js';
import { SAMPLE_ARGS } from '../fixtures/data.js';
import { harness } from '../helpers/harness.js';
import { callTool, connectInProcess, ERAS } from '../helpers/mcp.js';

const full = normalizeAccess(['profiles', 'inbox', 'events'], true);

describe('MCP surface', () => {
  it('matches the published tool schema snapshot', async () => {
    const { client, close } = await connectInProcess(() =>
      createServerFactory(harness().runtime)(full),
    );
    const { tools } = await client.listTools();
    await expect(`${JSON.stringify(tools, null, 2)}\n`).toMatchFileSnapshot(
      './__snapshots__/tools-list.json',
    );
    await close();
  });

  it('advertises flat object inputs and read-only annotations', async () => {
    const { client, close } = await connectInProcess(() =>
      createServerFactory(harness().runtime)(full),
    );
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(22);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema).not.toHaveProperty('oneOf');
      expect(tool.inputSchema).not.toHaveProperty('anyOf');
      expect(tool.outputSchema?.type).toBe('object');
      expect(tool.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      });
    }
    await close();
  });

  it.each(ERAS)('serves every tool over the %s era', async (era) => {
    const h = harness({ messages: true });
    const factory = createServerFactory(h.runtime);
    const { client, close } = await connectInProcess(() => factory(full), era);
    expect(client.getProtocolEra()).toBe(era);
    expect(client.getInstructions()).toContain('untrusted');
    await client.listTools();
    for (const tool of ALL_TOOLS) {
      const r = await callTool(client, tool.name, SAMPLE_ARGS[tool.name]);
      expect(r.isError, `${tool.name}: ${JSON.stringify(r.body)}`).toBe(false);
      expect(r.structured).toEqual(r.body);
    }
    const missing = await callTool(client, 'couchers_get_user', { user: 'nobody' });
    expect(missing.isError).toBe(true);
    expect(missing.body.error.category).toBe('not_found');
    const invalid = await callTool(client, 'couchers_search_users', {});
    expect(invalid.isError).toBe(true);
    expect(invalid.body.error.category).toBe('validation_error');
    await close();
  });
});
