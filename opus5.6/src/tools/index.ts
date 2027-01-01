import type * as z from 'zod/v4';
import type { ToolSpec } from './define-tool.js';
import { eventTools } from './events.js';
import { inboxTools } from './inbox.js';
import { messageTools } from './messages.js';
import { profileTools } from './profiles.js';
import type { Toolset } from './toolsets.js';

export const ALL_TOOLS: readonly ToolSpec<z.ZodObject, z.ZodObject>[] = [
  ...profileTools,
  ...inboxTools,
  ...messageTools,
  ...eventTools,
] as readonly ToolSpec<z.ZodObject, z.ZodObject>[];

export const selectTools = (options: {
  readonly toolsets: readonly Toolset[];
  readonly enableMessages: boolean;
  readonly scopes?: readonly string[];
}): readonly ToolSpec<z.ZodObject, z.ZodObject>[] =>
  ALL_TOOLS.filter((tool) => {
    if (!options.toolsets.includes(tool.toolset)) {
      return false;
    }
    if (tool.needsMessages === true && !options.enableMessages) {
      return false;
    }
    if (options.scopes !== undefined) {
      const needed = `couchers:${tool.toolset}`;
      if (!options.scopes.includes(needed)) {
        return false;
      }
      if (tool.needsMessages === true && !options.scopes.includes('couchers:messages')) {
        return false;
      }
    }
    return true;
  });
