export const TOOLSETS = ['profiles', 'inbox', 'events'] as const;
export type Toolset = (typeof TOOLSETS)[number];

export const SCOPES = {
  profiles: 'couchers:profiles',
  inbox: 'couchers:inbox',
  events: 'couchers:events',
  messages: 'couchers:messages',
} as const;

export const isToolset = (value: string): value is Toolset =>
  (TOOLSETS as readonly string[]).includes(value);

export const parseToolsets = (raw: string | undefined): readonly Toolset[] => {
  if (raw === undefined || raw.trim() === '') {
    return TOOLSETS;
  }
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const toolsets: Toolset[] = [];
  for (const part of parts) {
    if (!isToolset(part)) {
      throw new Error(`Unknown toolset "${part}". Use profiles, inbox, and/or events.`);
    }
    if (!toolsets.includes(part)) {
      toolsets.push(part);
    }
  }
  return toolsets;
};
