import manifest from '../../proto/allowed-methods-v1.json' with { type: 'json' };

export const PROBE_METHOD = '/org.couchers.blocking.Blocking/GetBlockedUsers';
export const METHODS_WITH_MESSAGE_BODIES = Object.freeze([
  '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  '/org.couchers.api.conversations.Conversations/SearchMessages',
] as const);
export const MANIFEST_VERSION = manifest.version;
export type AllowedMethod = (typeof manifest.methods)[number];
export const MANIFEST_METHODS = Object.freeze([...manifest.methods]);
export const ALLOWED_METHODS: ReadonlySet<string> = new Set(MANIFEST_METHODS);
export const MESSAGE_METHODS: ReadonlySet<string> = new Set(METHODS_WITH_MESSAGE_BODIES);

export function activeMethods(messages: boolean): ReadonlySet<string> {
  return new Set([...ALLOWED_METHODS].filter((method) => messages || !MESSAGE_METHODS.has(method)));
}

export function assertAllowed(allowed: ReadonlySet<string>, method: string): void {
  if (!allowed.has(method)) throw new Error('RPC method is not in the active read allowlist');
}
