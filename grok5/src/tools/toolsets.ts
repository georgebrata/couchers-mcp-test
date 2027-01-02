import { TOOLSETS, type Toolset } from '../config.js';
import type { ToolDefinition } from './define-tool.js';

export interface Access {
  readonly toolsets: readonly Toolset[];
  readonly messages: boolean;
}

export const MESSAGES_SCOPE = 'couchers:messages';
export const scopeFor = (toolset: Toolset): string => `couchers:${toolset}`;

export const SCOPE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  'couchers:profiles': 'View your account, profiles, friends, references and search for members',
  'couchers:inbox': 'View host requests, stays, inbox threads and notifications (metadata)',
  'couchers:events': 'View events, public trips and communities',
  [MESSAGES_SCOPE]: 'Read the content of your private messages',
};

export function normalizeAccess(toolsets: readonly Toolset[], messages: boolean): Access {
  const ordered = TOOLSETS.filter((t) => toolsets.includes(t));
  return { toolsets: ordered, messages: messages && ordered.includes('inbox') };
}

export function scopesFor(access: Access): string[] {
  return [...access.toolsets.map(scopeFor), ...(access.messages ? [MESSAGES_SCOPE] : [])];
}

export function accessFromScopes(scopes: readonly string[]): Access {
  return normalizeAccess(
    TOOLSETS.filter((t) => scopes.includes(scopeFor(t))),
    scopes.includes(MESSAGES_SCOPE),
  );
}

/** Intersection of two grants. The result never exceeds either input. */
export function intersectAccess(a: Access, b: Access): Access {
  return normalizeAccess(
    a.toolsets.filter((t) => b.toolsets.includes(t)),
    a.messages && b.messages,
  );
}

export const accessKey = (a: Access): string => `${a.toolsets.join(',')}|${a.messages}`;

export function selectTools(tools: readonly ToolDefinition[], access: Access): ToolDefinition[] {
  return tools.filter(
    (t) => access.toolsets.includes(t.toolset) && (!t.requiresMessages || access.messages),
  );
}
