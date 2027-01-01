import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { CouchersGateway } from '../../src/grpc/gateway.js';
import { createLogger } from '../../src/logger.js';
import { createCouchersServer } from '../../src/server.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';

const CALLS: ReadonlyArray<{ name: string; arguments: Record<string, unknown> }> = [
  { name: 'couchers_ping', arguments: {} },
  { name: 'couchers_get_account_info', arguments: {} },
  { name: 'couchers_get_user', arguments: { user: 'ada' } },
  { name: 'couchers_get_lite_users', arguments: { users: ['42'] } },
  { name: 'couchers_list_friends', arguments: { hydrate: true } },
  { name: 'couchers_list_friend_requests', arguments: {} },
  { name: 'couchers_search_users', arguments: { query: 'ada' } },
  { name: 'couchers_list_references', arguments: { to_user_id: '42' } },
  { name: 'couchers_list_pending_references', arguments: {} },
  { name: 'couchers_list_host_requests', arguments: {} },
  { name: 'couchers_get_host_request', arguments: { host_request_id: '9' } },
  { name: 'couchers_list_stays', arguments: { role: 'hosting' } },
  { name: 'couchers_get_response_rate', arguments: { user_id: '42' } },
  { name: 'couchers_list_message_threads', arguments: {} },
  { name: 'couchers_list_notifications', arguments: {} },
  { name: 'couchers_get_host_request_messages', arguments: { host_request_id: '9' } },
  { name: 'couchers_get_chat_messages', arguments: { group_chat_id: '3' } },
  { name: 'couchers_search_messages', arguments: { query: 'hi' } },
  { name: 'couchers_search_events', arguments: {} },
  { name: 'couchers_get_event', arguments: { event_id: '3' } },
  { name: 'couchers_list_public_trips', arguments: { community_id: '1' } },
  { name: 'couchers_list_communities', arguments: {} },
];

describe('all tools', () => {
  let fake: FakeCouchers | undefined;
  let gateway: CouchersGateway | undefined;

  afterEach(async () => {
    gateway?.close();
    await fake?.close();
  });

  it('matches the reviewed tools/list snapshot and succeeds for every tool', async () => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    const server = createCouchersServer({
      gateway,
      toolsets: ['profiles', 'inbox', 'events'],
      enableMessages: false,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(clientTransport);

    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toMatchSnapshot();
    expect(listed.tools).toHaveLength(19);

    for (const call of CALLS.filter((item) => !item.name.includes('messages'))) {
      const result = await client.callTool({ name: call.name, arguments: call.arguments });
      expect(result.isError, `${call.name}: ${JSON.stringify(result.content)}`).not.toBe(true);
      const payload = result.structuredContent as {
        _security: { content_trust: string };
        data: unknown;
      };
      expect(payload._security.content_trust).toBe('untrusted_third_party_member_data');
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain('ada@example.test');
      expect(serialized).not.toContain('+49 000');
      expect(serialized).not.toContain('52.52');
      expect(serialized).not.toContain('SECRET_MESSAGE_BODY');
    }

    await client.close();
    await server.close();
  });

  it('returns message text only when messages are enabled', async () => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    const server = createCouchersServer({
      gateway,
      toolsets: ['profiles', 'inbox', 'events'],
      enableMessages: true,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(clientTransport);
    const listed = await client.listTools();
    expect(listed.tools).toHaveLength(22);
    const result = await client.callTool({ name: 'couchers_list_notifications', arguments: {} });
    expect(JSON.stringify(result.structuredContent)).toContain('SECRET_MESSAGE_BODY');
    await client.close();
    await server.close();
  });
});
