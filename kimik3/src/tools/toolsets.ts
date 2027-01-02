import { ALL_TOOLSETS, isToolset, type Toolset } from '../config.js';
import { type ToolDefinition } from './define-tool.js';

/**
 * Access describes which tool partitions a session may see (PDF §5.2):
 * a set of toolsets plus the private message-content flag.
 */
export interface Access {
  readonly toolsets: ReadonlySet<Toolset>;
  readonly messages: boolean;
}

export function fullAccess(messages: boolean): Access {
  return { toolsets: new Set(ALL_TOOLSETS), messages };
}

export function accessFromToolsets(toolsets: readonly Toolset[], messages: boolean): Access {
  return { toolsets: new Set(toolsets), messages };
}

/** Builds an Access from parts, defaulting to no toolsets when empty. */
export function normalizeAccess(toolsets: readonly Toolset[], messages: boolean): Access {
  return accessFromToolsets(toolsets, messages);
}

export function intersectAccess(a: Access, b: Access): Access {
  const toolsets = new Set([...a.toolsets].filter((t) => b.toolsets.has(t)));
  return { toolsets, messages: a.messages && b.messages };
}

export function accessKey(access: Access): string {
  return `${[...access.toolsets].sort().join(',')}|${access.messages ? 'm' : '-'}`;
}

/** Tools visible under an access: toolset match plus the message-content gate. */
export function selectTools(tools: readonly ToolDefinition[], access: Access): ToolDefinition[] {
  return tools.filter(
    (tool) => access.toolsets.has(tool.toolset) && (!tool.requiresMessages || access.messages),
  );
}

/** OAuth scopes exposed by the remote authorization server (PDF §4.4). */
export const TOOLSET_SCOPES: Readonly<Record<Toolset, string>> = {
  profiles: 'couchers:profiles',
  inbox: 'couchers:inbox',
  events: 'couchers:events',
};

export const MESSAGES_SCOPE = 'couchers:messages';

export function scopesFor(access: Access): string[] {
  const scopes = [...access.toolsets].map((t) => TOOLSET_SCOPES[t]);
  if (access.messages) scopes.push(MESSAGES_SCOPE);
  return scopes.sort();
}

export function accessFromScopes(scopes: readonly string[]): Access {
  const toolsets = new Set<Toolset>();
  let messages = false;
  for (const scope of scopes) {
    if (scope === MESSAGES_SCOPE) {
      messages = true;
      continue;
    }
    const match = scope.match(/^couchers:(\w+)$/);
    if (match?.[1] && isToolset(match[1])) toolsets.add(match[1]);
  }
  return { toolsets, messages };
}
