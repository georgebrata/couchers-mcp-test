import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROBE_METHOD = '/org.couchers.blocking.Blocking/GetBlockedUsers';

export const MESSAGE_METHODS = [
  '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  '/org.couchers.api.conversations.Conversations/SearchMessages',
] as const;

function findPackageRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    try {
      readFileSync(path.join(dir, 'proto', 'allowed-methods-v1.json'));
      return dir;
    } catch {
      dir = path.dirname(dir);
    }
  }
  throw new Error('Unable to locate proto/allowed-methods-v1.json');
}

function loadJsonArray(fileName: string): string[] {
  const raw = readFileSync(path.join(findPackageRoot(), 'proto', fileName), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error(`${fileName} must be a JSON array of method strings`);
  }
  return parsed;
}

export function loadAllowlist(enableMessages: boolean): ReadonlySet<string> {
  const methods = enableMessages
    ? loadJsonArray('allowed-methods-v1.json')
    : loadJsonArray('allowed-methods-v1-no-messages.json');
  return new Set(methods);
}

export function loadFullV1Allowlist(): ReadonlySet<string> {
  return new Set(loadJsonArray('allowed-methods-v1.json'));
}

export class AllowlistError extends Error {
  readonly method: string;

  constructor(method: string) {
    super(`RPC ${method} is not on the couchers-mcp read-only allowlist`);
    this.name = 'AllowlistError';
    this.method = method;
  }
}

export function assertAllowed(
  method: string,
  allowlist: ReadonlySet<string>,
  options?: { allowProbe?: boolean },
): void {
  if (options?.allowProbe && method === PROBE_METHOD) {
    return;
  }
  if (!allowlist.has(method)) {
    throw new AllowlistError(method);
  }
}
