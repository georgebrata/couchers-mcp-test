import { TOOLSETS } from '../config.js';
import { conversationTools } from './conversations.js';
import { coreTools } from './core.js';
import type { ToolDefinition } from './define-tool.js';
import { eventTools } from './events.js';
import { referenceTools } from './references.js';
import { requestTools } from './requests.js';
import { searchTools } from './search.js';

/** Every v1 tool, in a stable order grouped by toolset. */
export const ALL_TOOLS: readonly ToolDefinition[] = Object.freeze(
  [
    ...coreTools,
    ...searchTools,
    ...referenceTools,
    ...requestTools,
    ...conversationTools,
    ...eventTools,
  ].sort(
    (a, b) =>
      TOOLSETS.indexOf(a.toolset) - TOOLSETS.indexOf(b.toolset) ||
      Number(a.requiresMessages) - Number(b.requiresMessages),
  ),
);
