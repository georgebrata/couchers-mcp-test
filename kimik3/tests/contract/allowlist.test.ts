import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PROTO_METHODS } from '../../src/gen/proto-meta.js';
import { METHODS } from '../../src/grpc/methods.js';
import { ALLOWED_METHODS } from '../../src/security/allowlist.js';
import { ALL_TOOLS } from '../../src/tools/registry.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const manifest: string[] = JSON.parse(
  readFileSync(`${root}/proto/allowed-methods-v1.json`, 'utf8'),
);
const noMessagesManifest: string[] = JSON.parse(
  readFileSync(`${root}/proto/allowed-methods-v1-no-messages.json`, 'utf8'),
);

const MESSAGE_RPCS = [
  '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  '/org.couchers.api.conversations.Conversations/SearchMessages',
];

const sorted = (xs: readonly string[]) => [...xs].sort();

describe('24-method allowlist parity (PDF §5.2, §7.2)', () => {
  it('the union of RPCs declared across the 22 tools equals the manifest exactly', () => {
    const union = new Set(ALL_TOOLS.flatMap((tool) => tool.methods));
    expect(sorted([...union])).toEqual(sorted(manifest));
    expect(union.size).toBe(24);
  });

  it('the runtime allowlist mirrors the manifest', () => {
    expect(sorted(ALLOWED_METHODS)).toEqual(sorted(manifest));
  });

  it('the gRPC method map covers exactly the manifest', () => {
    expect(sorted(Object.keys(METHODS))).toEqual(sorted(manifest));
  });

  it('the no-messages variant omits exactly the 3 message-content RPCs', () => {
    expect(sorted(noMessagesManifest)).toEqual(
      sorted(manifest.filter((m) => !MESSAGE_RPCS.includes(m))),
    );
    expect(noMessagesManifest).toHaveLength(21);
  });

  it('every manifest method exists in the compiled proto metadata at AUTH_LEVEL_SECURE', () => {
    for (const method of manifest) {
      const meta = PROTO_METHODS[method];
      expect(meta, method).toBeDefined();
      expect(meta!.authLevel, method).toBe('AUTH_LEVEL_SECURE');
    }
  });

  it('message-content tools declare exactly the message RPCs', () => {
    const messageTools = ALL_TOOLS.filter((t) => t.requiresMessages).map((t) => t.name);
    expect(sorted(messageTools)).toEqual([
      'couchers_get_chat_messages',
      'couchers_get_host_request_messages',
      'couchers_search_messages',
    ]);
  });
});
