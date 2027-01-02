// Runs against a real local Couchers backend prepared by `npm run integration:up`.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { CONTENT_TRUST } from '../../src/security/envelope.js';
import { Redactor, Secret } from '../../src/security/redaction.js';
import { ALL_TOOLS } from '../../src/tools/registry.js';
import { captureLogger, WIDE_LIMITS, type Loose } from '../helpers/harness.js';
import { callTool, connectInProcess, ERAS, testClient } from '../helpers/mcp.js';

interface Member {
  id: string;
  username: string;
}

interface Seed {
  me: Member & { email: string };
  host: Member;
  friend: Member;
  requester: Member;
  invited: Member;
  traveller: Member;
  hostRequestId: string;
  pendingRequestId: string;
  pastStayId: string;
  chatId: string;
  chatText: string;
  eventId: string;
  eventTitle: string;
  communityId: string;
  communityName: string;
  tripId: string;
  keys: { scoped: string; unrestricted: string; pingOnly: string; revoked: string };
}

const seedFile =
  process.env.COUCHERS_SEED_FILE ?? fileURLToPath(new URL('.seed.json', import.meta.url));
if (!existsSync(seedFile)) {
  throw new Error('No seeded backend found. Run "npm run integration:up" first (requires Docker).');
}
const seed = JSON.parse(readFileSync(seedFile, 'utf8')) as Seed;
const target = process.env.COUCHERS_INTEGRATION_TARGET ?? '127.0.0.1:1761';
const root = fileURLToPath(new URL('../..', import.meta.url));
const entry = ['--import', 'tsx', fileURLToPath(new URL('../../src/index.ts', import.meta.url))];
const MISSING_ID = '999999999';

const env = (key: string, messages = false) => ({
  COUCHERS_API_KEY: key,
  COUCHERS_GRPC_TARGET: target,
  COUCHERS_INSECURE_LOCALHOST: 'true',
  COUCHERS_ENABLE_MESSAGES: String(messages),
});

const closers: (() => Promise<void>)[] = [];
const redactor = new Redactor();
for (const key of Object.values(seed.keys)) redactor.register(key);
const logs = captureLogger(redactor);

async function connect(key: string, messages: boolean): Promise<Client> {
  const config = loadConfig(env(key, messages));
  const app = await createApp(config, new Secret(key), logs.logger, { limits: WIDE_LIMITS });
  const { client, close } = await connectInProcess(() => app.createServer(app.access));
  closers.push(async () => {
    await close();
    app.close();
  });
  return client;
}

async function ok(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await callTool(client, name, args);
  if (r.isError) throw new Error(`${name} failed: ${JSON.stringify(r.body)}\n${logs.text()}`);
  expect(r.structured._security.content_trust).toBe(CONTENT_TRUST);
  return r.structured as { data: Loose; page: Loose };
}

async function failure(client: Client, name: string, args: Record<string, unknown>) {
  const r = await callTool(client, name, args);
  expect(r.isError, name).toBe(true);
  return r.body.error.category as string;
}

const ids = (items: Loose[], field: string) => items.map((i) => i[field] as string);

let full: Client;
let limited: Client;
beforeAll(async () => {
  full = await connect(seed.keys.scoped, true);
  limited = await connect(seed.keys.scoped, false);
});
afterAll(async () => {
  await Promise.all(closers.map((c) => c()));
});

describe('startup scope probe', () => {
  const boot = (key: string) => createApp(loadConfig(env(key)), new Secret(key), logs.logger);

  it('rejects an unrestricted key through the CLI', async () => {
    const child = spawn(process.execPath, entry, {
      cwd: root,
      env: { PATH: process.env.PATH ?? '', ...env(seed.keys.unrestricted) },
    });
    let err = '';
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    const [code] = (await once(child, 'close')) as [number];
    expect(code).toBe(2);
    expect(err).toContain('unrestricted');
    expect(err).not.toContain(seed.keys.unrestricted);
  });

  it('rejects revoked and unknown keys', async () => {
    await expect(boot(seed.keys.revoked)).rejects.toMatchObject({ reason: 'unauthenticated' });
    await expect(boot('0'.repeat(64))).rejects.toMatchObject({ reason: 'unauthenticated' });
  });
});

describe('stdio end to end', () => {
  it.each(ERAS)('serves real data in the %s era', async (era) => {
    const client = testClient(era);
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: entry,
        cwd: root,
        env: { PATH: process.env.PATH ?? '', ...env(seed.keys.scoped) },
        stderr: 'ignore',
      }),
    );
    try {
      expect((await client.listTools()).tools).toHaveLength(19);
      const { data } = await ok(client, 'couchers_ping');
      expect(data.user).toMatchObject({ user_id: seed.me.id, username: seed.me.username });
    } finally {
      await client.close();
    }
  });
});

describe('profiles', () => {
  it('reads the account and hides contact details by default', async () => {
    const ping = await ok(full, 'couchers_ping');
    expect(ping.data.pending_friend_requests).toBeGreaterThanOrEqual(1);
    const account = await ok(full, 'couchers_get_account_info');
    expect(account.data.username).toBe(seed.me.username);
    expect(account.data.contact).toBeUndefined();
    const withContact = await ok(full, 'couchers_get_account_info', { include_contact: true });
    expect(withContact.data.contact.email).toBe(seed.me.email);
  });

  it('reads profiles without private fields', async () => {
    const { data } = await ok(full, 'couchers_get_user', { user: seed.friend.username });
    expect(data).toMatchObject({ user_id: seed.friend.id, friendship: 'friends' });
    expect(data.hosting_status).not.toBe('unknown');
    expect(data.home).toBeUndefined();
    for (const hidden of ['lat', 'lng', 'gender', 'avatar_url']) {
      expect(data).not.toHaveProperty(hidden);
    }
    const home = await ok(full, 'couchers_get_user', { user: seed.host.id, include_home: true });
    expect(home.data.home.max_guests).toBeGreaterThan(0);
  });

  it('resolves members in a batch', async () => {
    const { data } = await ok(full, 'couchers_get_lite_users', {
      users: [seed.host.id, 'no_such_member_zz'],
    });
    expect(data.results[0]).toMatchObject({ found: true, user: { username: seed.host.username } });
    expect(data.results[1].found).toBe(false);
  });

  it('lists friends and friend requests', async () => {
    const friends = await ok(full, 'couchers_list_friends', { hydrate: true });
    const friend = friends.data.friends.find((f: Loose) => f.user_id === seed.friend.id);
    expect(friend.user.username).toBe(seed.friend.username);
    const requests = await ok(full, 'couchers_list_friend_requests');
    expect(ids(requests.data.received, 'user_id')).toContain(seed.requester.id);
    expect(ids(requests.data.sent, 'user_id')).toContain(seed.invited.id);
  });

  it('searches members by text and area across pages', async () => {
    const byName = await ok(full, 'couchers_search_users', {
      query: seed.host.username,
      name_only: true,
    });
    expect(ids(byName.data.users, 'user_id')).toContain(seed.host.id);

    const query = {
      area: { lat: 38.72, lng: -9.14, radius_km: 10 },
      hosting_status: ['can_host', 'maybe'],
      guests: 1,
      page_size: 3,
    };
    const first = await ok(full, 'couchers_search_users', query);
    expect(first.data.users).toHaveLength(3);
    expect(first.page.has_more).toBe(true);
    const second = await ok(full, 'couchers_search_users', {
      ...query,
      cursor: first.page.next_cursor,
    });
    const seen = new Set(ids(first.data.users, 'user_id'));
    expect(second.data.users.length).toBeGreaterThan(0);
    expect(ids(second.data.users, 'user_id').some((id) => seen.has(id))).toBe(false);
  });

  it('lists written and pending references', async () => {
    const refs = await ok(full, 'couchers_list_references', {
      to_user_id: seed.me.id,
      types: ['friend'],
    });
    expect(refs.data.references[0]).toMatchObject({ type: 'friend', to_user_id: seed.me.id });
    const pending = await ok(full, 'couchers_list_pending_references');
    expect(ids(pending.data.pending, 'host_request_id')).toContain(seed.pastStayId);
  });
});

describe('inbox', () => {
  it('lists and reads host requests', async () => {
    const surfing = await ok(full, 'couchers_list_host_requests', {
      role: 'surfing',
      only_active: true,
      sort_by: 'from_date',
    });
    expect(ids(surfing.data.host_requests, 'host_request_id')).toContain(seed.hostRequestId);
    const pending = await ok(full, 'couchers_list_host_requests', {
      status: ['pending'],
      archived: false,
    });
    expect(ids(pending.data.host_requests, 'host_request_id')).toContain(seed.pendingRequestId);

    const one = await ok(full, 'couchers_get_host_request', {
      host_request_id: seed.hostRequestId,
    });
    expect(one.data).toMatchObject({
      host_user_id: seed.host.id,
      surfer_user_id: seed.me.id,
      status: 'confirmed',
    });
    expect(one.data.latest_message).toBeDefined();
    const hidden = await ok(limited, 'couchers_get_host_request', {
      host_request_id: seed.hostRequestId,
    });
    expect(hidden.data.latest_message).toBeUndefined();
  });

  it('lists stays and response rates', async () => {
    const stays = await ok(full, 'couchers_list_stays', { role: 'surfing' });
    expect(ids(stays.data.stays, 'host_request_id')).toContain(seed.hostRequestId);
    const rate = await ok(full, 'couchers_get_response_rate', { user_id: seed.host.id });
    expect(rate.data.response_rate).not.toBe('unknown');
  });

  it('lists threads and withholds previews by default', async () => {
    const { data } = await ok(limited, 'couchers_list_message_threads', { page_size: 20 });
    const chat = data.threads.find((t: Loose) => t.chat?.group_chat_id === seed.chatId);
    expect(chat.chat.is_direct).toBe(true);
    expect(chat.chat.latest_message).toBeUndefined();
    expect(data.threads.some((t: Loose) => t.kind === 'host_request')).toBe(true);
  });

  it('gates notification content', async () => {
    const find = (r: { data: Loose }, topic: string) =>
      r.data.notifications.find((n: Loose) => n.topic === topic);
    const hidden = await ok(limited, 'couchers_list_notifications', { page_size: 20 });
    expect(find(hidden, 'chat').content_withheld).toBe('messages_disabled');
    expect(find(hidden, 'api_key').content_withheld).toBe('restricted_topic');
    expect(find(hidden, 'friend_request').content_withheld).toBeUndefined();
    const shown = await ok(full, 'couchers_list_notifications', { page_size: 20 });
    expect(find(shown, 'chat').body).toBe(seed.chatText);
    expect(JSON.stringify(shown)).not.toContain(seed.keys.scoped);
  });

  it('reads and searches messages when enabled', async () => {
    const args = { host_request_id: seed.hostRequestId, page_size: 2 };
    const first = await ok(full, 'couchers_get_host_request_messages', args);
    expect(first.data.messages).toHaveLength(2);
    const next = await ok(full, 'couchers_get_host_request_messages', {
      ...args,
      cursor: first.page.next_cursor,
    });
    expect(next.data.messages[0].message_id).not.toBe(first.data.messages[0].message_id);

    const chat = await ok(full, 'couchers_get_chat_messages', { group_chat_id: seed.chatId });
    expect(ids(chat.data.messages, 'text')).toContain(seed.chatText);
    const found = await ok(full, 'couchers_search_messages', { query: seed.chatText.slice(0, 20) });
    expect(ids(found.data.results, 'group_chat_id')).toContain(seed.chatId);
  });
});

describe('events', () => {
  it('finds and reads events', async () => {
    const found = await ok(full, 'couchers_search_events', {
      query: seed.eventTitle,
      attending: true,
      community_id: seed.communityId,
    });
    expect(ids(found.data.events, 'event_id')).toContain(seed.eventId);
    const nearby = await ok(full, 'couchers_search_events', {
      area: { lat: -37.8, lng: 144.97, radius_km: 20 },
      after: new Date(Date.now() - 86_400_000).toISOString(),
    });
    expect(ids(nearby.data.events, 'event_id')).toContain(seed.eventId);
    const event = await ok(full, 'couchers_get_event', { event_id: seed.eventId });
    expect(event.data).toMatchObject({ title: seed.eventTitle, my_attendance: 'going' });
  });

  it('lists public trips by community and by member', async () => {
    const local = await ok(full, 'couchers_list_public_trips', { community_id: seed.communityId });
    expect(local.data.trips.find((t: Loose) => t.trip_id === seed.tripId)).toMatchObject({
      status: 'searching_for_host',
      traveller: { user_id: seed.traveller.id },
    });
    const mine = await ok(full, 'couchers_list_public_trips', {
      user_id: seed.traveller.id,
      include_past: true,
    });
    expect(ids(mine.data.trips, 'trip_id')).toContain(seed.tripId);
  });

  it('lists and searches communities', async () => {
    const own = await ok(full, 'couchers_list_communities');
    expect(
      own.data.communities.find((c: Loose) => c.community_id === seed.communityId),
    ).toMatchObject({ name: seed.communityName, is_member: true });
    const other = await ok(full, 'couchers_list_communities', { user_id: seed.friend.id });
    expect(ids(other.data.communities, 'community_id')).toContain(seed.communityId);
    const search = await ok(full, 'couchers_list_communities', { query: seed.communityName });
    expect(ids(search.data.communities, 'community_id')).toContain(seed.communityId);
  });
});

describe('errors and hygiene', () => {
  it('maps backend errors', async () => {
    expect(await failure(full, 'couchers_get_user', { user: 'no_such_member_zz' })).toBe(
      'not_found',
    );
    expect(await failure(full, 'couchers_get_event', { event_id: MISSING_ID })).toBe('not_found');
    expect(await failure(full, 'couchers_get_host_request', { host_request_id: MISSING_ID })).toBe(
      'not_found',
    );
    const narrow = await connect(seed.keys.pingOnly, false);
    expect(await failure(narrow, 'couchers_get_account_info', {})).toBe('scope_error');
  });

  it('covers every tool and keeps secrets and content out of logs', () => {
    const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    for (const tool of ALL_TOOLS) expect(source).toContain(`'${tool.name}'`);
    expect(logs.text()).toContain('tool.completed');
    for (const secret of [...Object.values(seed.keys), seed.chatText, seed.me.email]) {
      expect(logs.text()).not.toContain(secret);
    }
  });
});
