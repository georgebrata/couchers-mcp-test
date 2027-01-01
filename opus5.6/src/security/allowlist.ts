import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const PROBE_METHOD = '/org.couchers.blocking.Blocking/GetBlockedUsers';

export const MESSAGE_METHODS = [
  '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  '/org.couchers.api.conversations.Conversations/SearchMessages',
] as const;

const readList = (fileName: string): readonly string[] => {
  const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, 'proto', fileName), 'utf8'));
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error(`${fileName} must be a JSON array of method paths`);
  }
  return parsed.filter((item): item is string => typeof item === 'string');
};

export const ALLOWED_METHODS_V1 = readList('allowed-methods-v1.json');
export const ALLOWED_METHODS_V1_NO_MESSAGES = readList('allowed-methods-v1-no-messages.json');

const allowed = new Set<string>([...ALLOWED_METHODS_V1, PROBE_METHOD]);

export const isAllowedMethod = (method: string): boolean => allowed.has(method);

export const assertAllowedMethod = (method: string): void => {
  if (!isAllowedMethod(method)) {
    throw new Error(`RPC ${method} is not on the read-only allowlist`);
  }
};
