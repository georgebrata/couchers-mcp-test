import { describe, expect, it } from 'vitest';
import { User } from '../../src/gen/api.js';
import { Event } from '../../src/gen/events.js';
import { Message } from '../../src/gen/messages.js';
import { CONTENT_TRUST } from '../../src/security/envelope.js';
import { ALL_TOOLS } from '../../src/tools/registry.js';
import { areaToRect } from '../../src/tools/search.js';
import { FakeRpcError } from '../fake-backend/handlers.js';
import * as f from '../fixtures/data.js';
import { harness } from '../helpers/harness.js';

describe.each(ALL_TOOLS.map((t) => [t.name, t] as const))('%s', (name, tool) => {
  const args = f.SAMPLE_ARGS[name] ?? {};

  it('returns an enveloped result using only declared methods', async () => {
    const h = harness({ messages: true });
    const r = await h.ok(name, args);
    expect(r._security.content_trust).toBe(CONTENT_TRUST);
    expect(r._security.truncated).toBe(false);
    expect(Boolean(r.page)).toBe(tool.paged);
    expect(h.transport.calls.length).toBeGreaterThan(0);
    for (const c of h.transport.calls) {
      expect(tool.methods).toContain(c.method);
      const size = c.request.pageSize ?? c.request.number;
      if (tool.paged && size !== undefined) expect(size).toBe(10);
    }
  });

  it('rejects unknown arguments', async () => {
    const h = harness({ messages: true });
    expect((await h.fail(name, { ...args, bogus: 1 })).category).toBe('validation_error');
    expect(h.transport.calls).toHaveLength(0);
  });

  it('maps upstream failures', async () => {
    const h = harness({ messages: true });
    for (const m of tool.methods) {
      h.transport.handlers[m] = () => {
        throw new FakeRpcError(7);
      };
    }
    expect((await h.fail(name, args)).category).toBe('scope_error');
  });

  it('never exposes coordinates, images, gender or internal fields', async () => {
    const h = harness({ messages: true });
    const out = JSON.stringify(await h.ok(name, args));
    for (const leak of [
      String(f.CANARY.lat),
      String(f.CANARY.lng),
      f.CANARY.gender,
      f.CANARY.avatar,
      f.CANARY.email,
      f.CANARY.phone,
      f.CANARY.home,
      f.CANARY.security,
      'internal-search-id',
      'internal-key',
      'superuser',
    ]) {
      expect(out).not.toContain(leak);
    }
  });

  if (!tool.requiresMessages) {
    it('withholds message text by default and keeps PII out of logs', async () => {
      const h = harness();
      expect(JSON.stringify(await h.ok(name, args))).not.toContain(f.CANARY.message);
      for (const leak of ['Maria', 'maria', 'Bucharest', 'hiking', f.CANARY.email]) {
        expect(h.logs.text()).not.toContain(leak);
      }
    });
  } else {
    it('cannot reach message RPCs when messages are disabled', async () => {
      expect((await harness().fail(name, args)).category).toBe('scope_error');
    });
  }

  if (tool.paged) {
    it('passes the upstream cursor through on the next page', async () => {
      const h = harness({ messages: true });
      const first = await h.ok(name, args);
      expect(first.page?.has_more).toBe(true);
      expect(first.page?.next_cursor).not.toContain('upstream-page-2');
      h.transport.calls.length = 0;
      await h.ok(name, { ...args, cursor: first.page?.next_cursor });
      if (name !== 'couchers_list_friends') {
        expect(JSON.stringify(h.transport.calls[0]?.request)).toMatch(
          /upstream-page-2|endless|499/,
        );
      }
    });

    it('rejects oversized pages and forged cursors', async () => {
      const h = harness({ messages: true });
      expect((await h.fail(name, { ...args, page_size: 51 })).category).toBe('validation_error');
      expect((await h.fail(name, { ...args, cursor: 'abc.def' })).category).toBe(
        'validation_error',
      );
    });
  }
});

describe('profiles', () => {
  it('ping summarises the current user', async () => {
    const h = harness();
    const { data } = await h.ok('couchers_ping');
    expect(data.user).toEqual({ user_id: f.ME, username: 'alex', name: 'Maria Example' });
    expect(data.unseen.messages).toBe(3);
    h.transport.handlers['/org.couchers.api.core.API/Ping'] = () => ({});
    expect((await h.fail('couchers_ping')).category).toBe('internal_error');
  });

  it('includes contact details only on request', async () => {
    const h = harness();
    expect((await h.ok('couchers_get_account_info')).data.contact).toBeUndefined();
    const { data } = await h.ok('couchers_get_account_info', { include_contact: true });
    expect(data.contact).toEqual({ email: f.CANARY.email, phone: f.CANARY.phone });
    expect(data.birthdate_verified).toBe(true);
  });

  it('projects a profile and optional home details', async () => {
    const h = harness();
    const { data } = await h.ok('couchers_get_user', { user: 'maria' });
    expect(data).toMatchObject({
      hosting_status: 'can_host',
      response_rate: 'most',
      friendship: 'friends',
      languages: [{ code: 'eng', fluency: 'fluent' }],
      last_active: '2027-01-10',
    });
    expect(data.home).toBeUndefined();
    const full = await h.ok('couchers_get_user', { user: 'maria', include_home: true });
    expect(full.data.home).toMatchObject({ about_place: f.CANARY.home, max_guests: 2 });
  });

  it('handles sparse and ghost profiles', async () => {
    const h = harness();
    h.transport.handlers['/org.couchers.api.core.API/GetUser'] = () =>
      User.fromPartial({ userId: '5', isGhost: true, hostingStatus: -1 });
    const { data } = await h.ok('couchers_get_user', { user: '5', include_home: true });
    expect(data).toMatchObject({
      unavailable: true,
      hosting_status: 'unknown',
      response_rate: 'unknown',
    });
  });

  it('truncates long bios', async () => {
    const h = harness();
    h.transport.handlers['/org.couchers.api.core.API/GetUser'] = () => ({
      ...f.user(),
      aboutMe: 'a'.repeat(5000),
    });
    const r = await h.ok('couchers_get_user', { user: 'maria' });
    expect(r._security).toMatchObject({ truncated: true, truncated_fields: ['about_me'] });
    expect(r.data.about_me).toHaveLength(2048);
  });

  it.each(['', 'Maria', '../x', '9999999999999999999', 'a'])(
    'rejects user ref %j',
    async (user) => {
      expect((await harness().fail('couchers_get_user', { user })).category).toBe(
        'validation_error',
      );
    },
  );

  it('reports missing users in batch lookups', async () => {
    const h = harness();
    const { data } = await h.ok('couchers_get_lite_users', { users: ['1002', '1002', 'nobody'] });
    expect(h.last().users).toEqual(['1002', 'nobody']);
    expect(data.results[1]).toEqual({ query: 'nobody', found: false });
    await h.fail('couchers_get_lite_users', { users: Array.from({ length: 51 }, () => '1') });
  });

  it('pages friends locally and hydrates on demand', async () => {
    const h = harness();
    const first = await h.ok('couchers_list_friends');
    expect(first.data.friends[0]).toEqual({ user_id: '1002' });
    expect(first.page?.total_items).toBe(12);
    expect(h.transport.calls).toHaveLength(1);
    const second = await h.ok('couchers_list_friends', { cursor: first.page?.next_cursor });
    expect(second.data.friends).toHaveLength(2);
    expect(second.page).toMatchObject({ has_more: false, next_cursor: null });
    const hydrated = await h.ok('couchers_list_friends', { hydrate: true });
    expect(hydrated.data.friends[0].user.username).toBe('maria');
  });

  it('caps friend requests', async () => {
    const h = harness();
    h.transport.handlers['/org.couchers.api.core.API/ListFriendRequests'] = () => ({
      sent: Array.from({ length: 60 }, (_, i) => ({
        friendRequestId: String(i + 1),
        state: 0,
        userId: '9',
        sent: true,
      })),
    });
    const r = await h.ok('couchers_list_friend_requests');
    expect(r.data.sent).toHaveLength(50);
    expect(r.data.total_sent).toBe(60);
    expect(r._security.truncated_fields).toEqual(['sent']);
  });

  it('requires a user for references', async () => {
    const h = harness();
    await h.fail('couchers_list_references');
    await h.ok('couchers_list_references', { from_user_id: '7', types: ['hosted'] });
    expect(h.last()).toMatchObject({ fromUserId: '7', toUserId: '0', referenceTypeFilter: [2] });
  });
});

describe('search', () => {
  it('converts an area to a rectangle and maps filters', async () => {
    const h = harness();
    await h.ok('couchers_search_users', {
      area: { lat: 10, lng: 20, radius_km: 10 },
      hosting_status: ['can_host'],
      meetup_status: ['open_to_meetup'],
      guests: 2,
      languages: ['eng'],
      wheelchair_accessible: true,
      last_minute: true,
      only_with_references: true,
    });
    expect(h.last()).toMatchObject({
      searchIn: { $case: 'searchInRectangle' },
      hostingStatusFilter: [2],
      meetupStatusFilter: [3],
      guests: 2,
      languageAbilityFilter: [{ code: 'eng', fluency: 2 }],
      wheelchairAccessible: true,
      lastMinute: true,
    });
  });

  it('clamps rectangles to the globe', () => {
    const r = areaToRect({ lat: 89.9, lng: 179.9, radius_km: 100 });
    expect(r.latMax).toBe(90);
    expect(r.lngMax).toBe(180);
  });

  it('rejects unbounded or pinpoint searches', async () => {
    const h = harness();
    await h.fail('couchers_search_users', {});
    await h.fail('couchers_search_users', { area: { lat: 0, lng: 0, radius_km: 0.5 } });
    await h.fail('couchers_search_users', { area: { lat: 0, lng: 0, radius_km: 500 } });
  });

  it('stops after ten pages', async () => {
    const h = harness();
    let cursor: string | undefined;
    for (let i = 1; i <= 10; i++) {
      const r = await h.ok('couchers_search_users', { query: 'hiking', ...(cursor && { cursor }) });
      if (i === 10) expect(r.page).toMatchObject({ has_more: false, limit_reached: true });
      cursor = r.page?.next_cursor ?? undefined;
    }
    expect(cursor).toBeUndefined();
  });

  it('rejects a cursor reused with other filters', async () => {
    const h = harness();
    const r = await h.ok('couchers_search_users', { query: 'hiking' });
    const e = await h.fail('couchers_search_users', {
      query: 'chess',
      cursor: r.page?.next_cursor,
    });
    expect(e.message).toMatch(/different/);
  });

  it('maps event search filters', async () => {
    const h = harness();
    await h.ok('couchers_search_events', {
      area: { lat: 1, lng: 2, radius_km: 5 },
      after: '2027-01-01T00:00:00Z',
      before: '2027-02-01T00:00:00+02:00',
    });
    expect(h.last().searchIn.searchInArea.radius).toBe(5000);
    expect(h.last().after).toEqual(new Date('2027-01-01T00:00:00Z'));
    await h.ok('couchers_search_events', { community_id: '20' });
    expect(h.last().searchIn).toEqual({ $case: 'searchInCommunityId', searchInCommunityId: '20' });
    await h.fail('couchers_search_events', {
      community_id: '20',
      area: { lat: 1, lng: 2, radius_km: 5 },
    });
    await h.fail('couchers_search_events', {
      after: '2027-02-01T00:00:00Z',
      before: '2027-01-01T00:00:00Z',
    });
  });
});

describe('inbox', () => {
  it('preserves 64-bit identifiers', async () => {
    const h = harness();
    const { data } = await h.ok('couchers_get_host_request', { host_request_id: f.BIG_ID });
    expect(data.host_request_id).toBe(f.BIG_ID);
    expect(h.last().hostRequestId).toBe(f.BIG_ID);
    await h.fail('couchers_get_host_request', { host_request_id: 12 });
    await h.fail('couchers_get_host_request', { host_request_id: '9223372036854775808' });
  });

  it('maps host request filters', async () => {
    const h = harness();
    await h.ok('couchers_list_host_requests', {
      role: 'hosting',
      status: ['pending'],
      sort_by: 'from_date',
    });
    expect(h.last()).toMatchObject({
      onlyReceived: true,
      onlySent: false,
      statusIn: [0],
      sortBy: 1,
    });
    await h.ok('couchers_list_host_requests', { role: 'surfing' });
    expect(h.last().onlySent).toBe(true);
    await h.ok('couchers_list_host_requests', { archived: false });
    expect(h.last().onlyArchived).toBe(false);
    await h.fail('couchers_list_host_requests', { role: 'hosting', archived: true });
  });

  it('requires a stay role', async () => {
    await harness().fail('couchers_list_stays', {});
  });

  it('adds previews when messages are enabled', async () => {
    const h = harness({ messages: true });
    const { data } = await h.ok('couchers_list_message_threads', { categories: ['chats'] });
    expect(h.last().categories).toEqual([1]);
    expect(data.threads[0].chat.latest_message.text).toBe(f.CANARY.message);
    expect(data.threads[0].chat.muted).toBe(true);
    expect(data.threads[1].host_request.latest_message.text).toBe(f.CANARY.message);
  });

  it('skips unknown thread kinds', async () => {
    const h = harness();
    h.transport.handlers['/org.couchers.api.conversations.Conversations/ListMessageThreads'] =
      () => ({
        threads: [
          {},
          { thread: { $case: 'groupChat', groupChat: { ...f.groupChat(), muteInfo: undefined } } },
        ],
      });
    const { data } = await h.ok('couchers_list_message_threads');
    expect(data.threads).toHaveLength(1);
    expect(data.threads[0].chat.muted).toBe(false);
  });

  it.each([
    [undefined, { response_rate: 'unknown' }],
    [{ $case: 'insufficientData', insufficientData: {} }, { response_rate: 'insufficient_data' }],
    [
      { $case: 'some', some: { responseTimeP33: { seconds: '60', nanos: 0 } } },
      { response_rate: 'some', response_time_p33_seconds: 60 },
    ],
    [
      { $case: 'almostAll', almostAll: { responseTimeP66: { seconds: '90', nanos: 0 } } },
      { response_rate: 'almost_all', response_time_p66_seconds: 90 },
    ],
  ])('maps response rate %#', async (rate, expected) => {
    const h = harness();
    h.transport.handlers['/org.couchers.api.requests.Requests/GetResponseRate'] = () =>
      ({ responseRate: rate }) as never;
    expect((await h.ok('couchers_get_response_rate', { user_id: '5' })).data).toEqual({
      user_id: '5',
      ...expected,
    });
  });

  it('projects every message kind', async () => {
    const h = harness({ messages: true });
    const target = { targetUserId: '8' };
    const contents = [
      { $case: 'chatCreated', chatCreated: {} },
      { $case: 'chatEdited', chatEdited: {} },
      { $case: 'userLeft', userLeft: {} },
      { $case: 'userInvited', userInvited: target },
      { $case: 'userMadeAdmin', userMadeAdmin: target },
      { $case: 'userRemovedAdmin', userRemovedAdmin: target },
      { $case: 'groupChatUserRemoved', groupChatUserRemoved: target },
      { $case: 'hostRequestStatusChanged', hostRequestStatusChanged: { status: 1 } },
      undefined,
    ];
    h.transport.handlers['/org.couchers.api.conversations.Conversations/GetGroupChatMessages'] =
      () => ({
        messages: contents.map((content) =>
          Message.fromPartial({ messageId: '1', content } as never),
        ),
        noMore: true,
      });
    const r = await h.ok('couchers_get_chat_messages', { group_chat_id: '7' });
    expect(r.data.messages.map((m: { kind: string }) => m.kind)).toEqual([
      'chat_created',
      'chat_edited',
      'user_left',
      'user_invited',
      'user_made_admin',
      'user_removed_admin',
      'user_removed',
      'status_changed',
      'unknown',
    ]);
    expect(r.data.messages[7].status).toBe('accepted');
    expect(r.page?.has_more).toBe(false);
  });

  it('bounds the total size of a message page', async () => {
    const h = harness({ messages: true });
    h.transport.handlers['/org.couchers.api.conversations.Conversations/GetGroupChatMessages'] =
      () => ({
        messages: Array.from({ length: 50 }, (_, i) => f.message(String(i + 1), 'x'.repeat(9000))),
        noMore: true,
      });
    const r = await h.ok('couchers_get_chat_messages', { group_chat_id: '7', page_size: 50 });
    expect(JSON.stringify(r).length).toBeLessThan(120_000);
    expect(r._security.truncated).toBe(true);
  });

  it('drops empty search results', async () => {
    const h = harness({ messages: true });
    h.transport.handlers['/org.couchers.api.conversations.Conversations/SearchMessages'] = () => ({
      results: [{ groupChatId: '7' }],
    });
    expect((await h.ok('couchers_search_messages', { query: 'hi' })).data.results).toEqual([]);
  });

  it('gates notification content by topic', async () => {
    const closed = (await harness().ok('couchers_list_notifications')).data.notifications;
    expect(closed[0]).toMatchObject({
      body: 'Starts soon',
      url: 'https://couchers.org/event/300/meetup',
    });
    expect(closed[1].content_withheld).toBe('messages_disabled');
    expect(closed[3]).toMatchObject({ content_withheld: 'restricted_topic' });
    expect(closed[3].title).toBeUndefined();
    const open = (await harness({ messages: true }).ok('couchers_list_notifications')).data
      .notifications;
    expect(open[1].body).toBe(f.CANARY.message);
    expect(open[4].content_withheld).toBe('restricted_topic');
  });
});

describe('events', () => {
  it('projects event details', async () => {
    const { data } = await harness().ok('couchers_get_event', { event_id: '300' });
    expect(data).toMatchObject({
      url: 'https://couchers.org/event/300/board-games-night',
      owner: { kind: 'community', id: '20' },
      recurrence: { weekday: 'sunday', every_n_weeks: 1 },
      my_attendance: 'going',
    });
  });

  it.each([
    [
      { $case: 'ownerUserId', ownerUserId: '4' },
      { kind: 'user', id: '4' },
    ],
    [
      { $case: 'ownerGroupId', ownerGroupId: '6' },
      { kind: 'group', id: '6' },
    ],
    [undefined, undefined],
  ])('projects sparse events %#', async (owner, expected) => {
    const h = harness();
    h.transport.handlers['/org.couchers.api.events.Events/GetEvent'] = () =>
      Event.fromPartial({ eventId: '3', owner } as never);
    const { data } = await h.ok('couchers_get_event', { event_id: '3' });
    expect(data.owner).toEqual(expected);
    expect(data.url).toBe('https://couchers.org/event/3/e');
  });

  it('routes public trip queries', async () => {
    const h = harness();
    const { data } = await h.ok('couchers_list_public_trips', { user_id: '5', include_past: true });
    expect(h.transport.calls[0]?.method).toMatch(/ByUser$/);
    expect(h.last().includePast).toBe(true);
    expect(data.trips[0].traveller.about_me).toBeUndefined();
    await h.fail('couchers_list_public_trips', {});
    await h.fail('couchers_list_public_trips', { user_id: '5', community_id: '2' });
    await h.fail('couchers_list_public_trips', { community_id: '2', include_past: true });
    await h.fail('couchers_list_public_trips', { community_id: '2', page_size: 26 });
  });

  it('routes community queries', async () => {
    const h = harness();
    const r = await h.ok('couchers_list_communities', { query: 'buch' });
    expect(r.page?.has_more).toBe(false);
    expect(r.data.communities[0].parents).toEqual(['Romania']);
    await h.ok('couchers_list_communities', { user_id: '42' });
    expect(h.last().userId).toBe(42);
    await h.fail('couchers_list_communities', { query: 'ab' });
    await h.fail('couchers_list_communities', { query: 'abc', user_id: '4' });
    await h.fail('couchers_list_communities', { user_id: '5000000000' });
  });
});
