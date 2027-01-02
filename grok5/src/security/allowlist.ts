import { ALLOWED_METHODS_MANIFEST } from '../gen/proto-meta.js';

/** The exact set of gRPC methods a v1 key may call. Mirrors proto/allowed-methods-v1.json. */
export type AllowedMethod = (typeof ALLOWED_METHODS_MANIFEST)[number];

export const ALLOWED_METHODS: readonly AllowedMethod[] = Object.freeze([
  ...ALLOWED_METHODS_MANIFEST,
]);

/** Methods that return private message content. */
export const MESSAGE_METHODS: readonly AllowedMethod[] = Object.freeze([
  '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  '/org.couchers.api.conversations.Conversations/SearchMessages',
] satisfies AllowedMethod[]);

/** A harmless read outside the allowlist. A correctly scoped key is denied. */
export const PROBE_METHOD = '/org.couchers.blocking.Blocking/GetBlockedUsers';

const ALLOWED_SET: ReadonlySet<string> = new Set(ALLOWED_METHODS);
const MESSAGE_SET: ReadonlySet<string> = new Set(MESSAGE_METHODS);

export class MethodNotAllowedError extends Error {
  override readonly name = 'MethodNotAllowedError';
  constructor(readonly method: string) {
    super(`gRPC method is not allowed: ${method}`);
  }
}

export function isAllowedMethod(method: string): method is AllowedMethod {
  return ALLOWED_SET.has(method);
}

export function isMessageMethod(method: string): boolean {
  return MESSAGE_SET.has(method);
}

/** Methods usable at runtime for the given configuration. */
export function runtimeAllowlist(enableMessages: boolean): ReadonlySet<AllowedMethod> {
  return new Set(ALLOWED_METHODS.filter((m) => enableMessages || !MESSAGE_SET.has(m)));
}

export function assertAllowed(allowed: ReadonlySet<string>, method: string): void {
  if (!allowed.has(method)) throw new MethodNotAllowedError(method);
}
