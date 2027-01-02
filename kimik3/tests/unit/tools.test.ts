import { status } from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';
import { GetAccountInfoRes } from '../../src/gen/account.js';
import {
  GetLiteUsersRes,
  ListFriendRequestsRes,
  ListFriendsRes,
  PingRes,
  User,
} from '../../src/gen/api.js';
import { ListUserCommunitiesRes, SearchCommunitiesRes } from '../../src/gen/communities.js';
import {
  GetGroupChatMessagesRes,
  ListMessageThreadsRes,
  SearchMessagesRes,
} from '../../src/gen/conversations.js';
import { Event } from '../../src/gen/events.js';
import { Message } from '../../src/gen/messages.js';
import { ListNotificationsRes } from '../../src/gen/notifications.js';
import { ListPublicTripsRes } from '../../src/gen/public_trips.js';
import { ListPendingReferencesToWriteRes, ListReferencesRes } from '../../src/gen/references.js';
import {
  GetHostRequestMessagesRes,
  GetResponseRateRes,
  HostRequest,
  ListHostRequestsRes,
  ListStaysRes,
} from '../../src/gen/requests.js';
import { EventSearchRes, UserSearchV2Res } from '../../src/gen/search.js';
import { RpcError } from '../../src/grpc/errors.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import { nullLogger } from '../../src/observability/logger.js';
import { type AllowedMethod } from '../../src/security/allowlist.js';
import { createCursorCodec } from '../../src/security/cursor.js';
import { type ToolDefinition, type ToolRuntime } from '../../src/tools/define-tool.js';
import { ALL_TOOLS } from '../../src/tools/registry.js';
import { accessFromToolsets, fullAccess, selectTools } from '../../src/tools/toolsets.js';
import { CANARY, IDS, SAMPLE_ARGS } from '../fixtures/data.js';
import { stubGateway, type GatewayHandler } from '../helpers/gateway.js';
import { type Loose } from '../helpers/harness.js';

const hugeBio = 'Big bio about hosting and travel. '.repeat(400);

/** Default decoded responses for every allowed method (built with fromPartial for realistic defaults). */
function defaultFixtures(): Partial<Record<AllowedMethod, GatewayHandler>> {
  const liteUser = {
    userId: '1002',
    username: 'friendo',
    name: CANARY,
    city: 'Porto',
    age: 31,
    hasStrongVerification: true,
  };
  const hostRequest = HostRequest.fromPartial({
    hostRequestId: IDS.hostRequest,
    surferUserId: '1002',
    hostUserId: '1001',
    status: 0,
    fromDate: '2027-02-10',
    toDate: '2027-02-14',
    timezone: 'Europe/Lisbon',
    hostingCity: 'Lisbon',
    unseenMessageCount: 2,
    latestMessage: {
      messageId: '77',
      authorUserId: '1002',
      content: { $case: 'text', text: { text: `Hello ${CANARY}` } },
    },
  });
  const message = Message.fromPartial({
    messageId: '77',
    authorUserId: '1002',
    content: { $case: 'text', text: { text: `Hello ${CANARY}` } },
  });
  return {
    '/org.couchers.api.core.API/Ping': () =>
      PingRes.fromPartial({
        user: {
          userId: '1001',
          username: 'tester',
          name: CANARY,
          city: 'Lisbon',
          hostingStatus: 2,
          meetupStatus: 3,
        },
        unseenMessageCount: 2,
        unseenSentHostRequestCount: 1,
        unseenReceivedHostRequestCount: 1,
        pendingFriendRequestCount: 1,
        unseenNotificationCount: 3,
      }),
    '/org.couchers.api.account.Account/GetAccountInfo': () =>
      GetAccountInfoRes.fromPartial({
        username: 'tester',
        email: 'tester@example.org',
        profileComplete: true,
        myHomeComplete: true,
        displayPhone: '+351 900 000 000',
        phoneVerified: true,
        timezone: 'Europe/Lisbon',
        hasStrongVerification: true,
        doNotEmail: false,
        uiLanguagePreference: 'en',
      }),
    '/org.couchers.api.core.API/GetUser': () =>
      User.fromPartial({
        userId: '1002',
        username: 'friendo',
        name: CANARY,
        city: 'Porto',
        hostingStatus: 2,
        meetupStatus: 3,
        verification: 1,
        numReferences: 7,
        age: 31,
        aboutMe: hugeBio,
        aboutPlace: 'A flat',
        languageAbilities: [{ code: 'eng', fluency: 3 }],
        friends: 1,
        avatarUrl: 'https://cdn.example.org/avatar.jpg',
        lat: 41.15,
        lng: -8.61,
      }),
    '/org.couchers.api.core.API/GetLiteUsers': (req: Loose) =>
      GetLiteUsersRes.fromPartial({
        responses: (req.users as string[]).map((q: string) =>
          q === 'ghost'
            ? { query: q, resp: { $case: 'notFound', notFound: true } }
            : { query: q, resp: { $case: 'user', user: liteUser } },
        ),
      } as never),
    '/org.couchers.api.core.API/ListFriends': () =>
      ListFriendsRes.fromPartial({ userIds: ['1002', '1003'] }),
    '/org.couchers.api.core.API/ListFriendRequests': () =>
      ListFriendRequestsRes.fromPartial({
        sent: [{ friendRequestId: '2001', userId: '1003', sent: true, state: 0 }],
        received: [{ friendRequestId: '2002', userId: '1002', sent: false, state: 0 }],
      }),
    '/org.couchers.api.search.Search/UserSearchV2': () =>
      UserSearchV2Res.fromPartial({
        results: [
          {
            userId: '1002',
            username: 'friendo',
            name: CANARY,
            city: 'Porto',
            age: 31,
            hostingStatus: 2,
            meetupStatus: 3,
            numReferences: 7,
            hasStrongVerification: true,
            profileSnippet: 'Host in Porto',
          },
        ],
        nextPageToken: 'tok-2',
        totalItems: 41,
      }),
    '/org.couchers.api.references.References/ListReferences': () =>
      ListReferencesRes.fromPartial({
        references: [
          {
            referenceId: '3001',
            fromUserId: '1002',
            toUserId: '1001',
            referenceType: 2,
            text: `Great host ${CANARY}`,
            hostRequestId: IDS.hostRequest,
          },
        ],
        nextPageToken: '',
      }),
    '/org.couchers.api.references.References/ListPendingReferencesToWrite': () =>
      ListPendingReferencesToWriteRes.fromPartial({
        pendingReferences: [{ hostRequestId: IDS.hostRequest, referenceType: 1 }],
      }),
    '/org.couchers.api.requests.Requests/ListHostRequests': () =>
      ListHostRequestsRes.fromPartial({
        hostRequests: [hostRequest],
        noMore: false,
        nextPageToken: 'tok-2',
      }),
    '/org.couchers.api.requests.Requests/GetHostRequest': () => hostRequest,
    '/org.couchers.api.requests.Requests/GetHostRequestMessages': () =>
      GetHostRequestMessagesRes.fromPartial({
        messages: [message],
        lastMessageId: '77',
        noMore: true,
      }),
    '/org.couchers.api.requests.Requests/ListStays': () =>
      ListStaysRes.fromPartial({ hostRequests: [hostRequest], nextPageToken: '' }),
    '/org.couchers.api.requests.Requests/GetResponseRate': () =>
      GetResponseRateRes.fromPartial({
        responseRate: { $case: 'almostAll', almostAll: {} },
      }),
    '/org.couchers.api.conversations.Conversations/ListMessageThreads': () =>
      ListMessageThreadsRes.fromPartial({
        threads: [
          { thread: { $case: 'hostRequest', hostRequest } },
          {
            thread: {
              $case: 'groupChat',
              groupChat: {
                groupChatId: IDS.groupChat,
                title: 'Lisbon surfers',
                memberUserIds: ['1001', '1002'],
                adminUserIds: ['1001'],
                unseenMessageCount: 1,
                latestMessage: message,
              },
            },
          },
        ],
        nextPageToken: '',
      } as never),
    '/org.couchers.api.conversations.Conversations/GetGroupChatMessages': () =>
      GetGroupChatMessagesRes.fromPartial({
        messages: [message],
        lastMessageId: '77',
        noMore: true,
      }),
    '/org.couchers.api.conversations.Conversations/SearchMessages': () =>
      SearchMessagesRes.fromPartial({
        results: [{ groupChatId: IDS.groupChat, message }],
        lastMessageId: '77',
        noMore: true,
      }),
    '/org.couchers.api.search.Search/EventSearch': () =>
      EventSearchRes.fromPartial({
        events: [
          {
            eventId: IDS.event,
            title: 'Weekly meetup',
            slug: 'weekly-meetup',
            content: 'Bring snacks',
            timezone: 'Europe/Lisbon',
            creatorUserId: '1002',
            attendanceState: 2,
            goingCount: 12,
            organizerCount: 1,
            subscriberCount: 3,
            location: { address: 'Central square' },
            owner: { $case: 'ownerCommunityId', ownerCommunityId: IDS.community },
          },
        ],
        nextPageToken: '',
        totalItems: 1,
      }),
    '/org.couchers.api.events.Events/GetEvent': () =>
      Event.fromPartial({
        eventId: IDS.event,
        title: 'Weekly meetup',
        slug: 'weekly-meetup',
        content: 'Bring snacks',
        timezone: 'Europe/Lisbon',
        creatorUserId: '1002',
        attendanceState: 2,
        goingCount: 12,
        organizerCount: 1,
        subscriberCount: 3,
        location: { address: 'Central square' },
        owner: { $case: 'ownerCommunityId', ownerCommunityId: IDS.community },
      }),
    '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips': () =>
      ListPublicTripsRes.fromPartial({
        publicTrips: [
          {
            tripId: IDS.trip,
            user: { userId: '1002', username: 'friendo' },
            communityId: IDS.community,
            communityName: 'Lisbon',
            fromDate: '2027-03-01',
            toDate: '2027-03-05',
            timezone: 'Europe/Lisbon',
            description: 'Coming to town',
            status: 1,
          },
        ],
        nextPageToken: '',
      }),
    '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser': () =>
      ListPublicTripsRes.fromPartial({
        publicTrips: [
          {
            tripId: IDS.trip,
            communityId: IDS.community,
            fromDate: '2027-03-01',
            toDate: '2027-03-05',
            timezone: 'Europe/Lisbon',
            description: 'Coming to town',
            status: 1,
          },
        ],
        nextPageToken: '',
      }),
    '/org.couchers.api.communities.Communities/ListUserCommunities': () =>
      ListUserCommunitiesRes.fromPartial({
        communities: [
          {
            communityId: IDS.community,
            name: 'Lisbon',
            slug: 'lisbon',
            description: 'Lisbon community',
            memberCount: 1200,
            member: true,
            admin: false,
          },
        ],
        nextPageToken: '',
      }),
    '/org.couchers.api.communities.Communities/SearchCommunities': () =>
      SearchCommunitiesRes.fromPartial({
        communities: [
          {
            communityId: IDS.community,
            name: 'Lisbon',
            slug: 'lisbon',
            description: 'Lisbon community',
            memberCount: 1200,
            member: false,
            admin: false,
          },
        ],
      }),
    '/org.couchers.notifications.Notifications/ListNotifications': () =>
      ListNotificationsRes.fromPartial({
        notifications: [
          {
            notificationId: IDS.notification,
            topic: 'host_request',
            action: 'create',
            title: 'New host request',
            body: `${CANARY} wants to stay`,
            url: 'https://couchers.org/messages',
            isSeen: false,
          },
        ],
        nextPageToken: '',
      }),
  };
}

function runtime(handlers?: Partial<Record<AllowedMethod, GatewayHandler>>) {
  const gateway = stubGateway(handlers ?? defaultFixtures());
  const rt: ToolRuntime = {
    gateway,
    limiter: new RateLimiter({
      perToolPerMinute: 1000,
      aggregatePerMinute: 1000,
      maxConcurrency: 5,
      rpcTimeoutMs: 1000,
    }),
    cursors: createCursorCodec('tools-test-secret'),
    logger: nullLogger,
  };
  return { gateway, rt };
}

function tool(name: string): ToolDefinition {
  const found = ALL_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`unknown tool ${name}`);
  return found;
}

async function run(
  name: string,
  args: Record<string, unknown>,
  handlers?: Partial<Record<AllowedMethod, GatewayHandler>>,
  messagesEnabled = false,
) {
  const { gateway, rt } = runtime(handlers);
  const result = await tool(name).execute(rt, args, { messagesEnabled });
  return { result, gateway };
}

describe('tool catalog', () => {
  it('registers exactly 22 read-only tools', () => {
    expect(ALL_TOOLS).toHaveLength(22);
    expect(new Set(ALL_TOOLS.map((t) => t.name)).size).toBe(22);
  });

  it('every tool succeeds with sample args and returns the untrusted envelope', async () => {
    for (const t of ALL_TOOLS) {
      const { result } = await run(t.name, SAMPLE_ARGS[t.name] ?? {}, undefined, true);
      expect(result.ok, t.name).toBe(true);
      if (result.ok) {
        expect(result.envelope._security.content_trust).toBe('untrusted_third_party_member_data');
        expect(result.envelope.data).toBeDefined();
      }
    }
  });
});

describe('toolset filtering (PDF §5.2)', () => {
  it('profiles toolset has 9 tools', () => {
    const tools = selectTools(ALL_TOOLS, accessFromToolsets(['profiles'], false));
    expect(tools).toHaveLength(9);
  });

  it('inbox toolset has 6 tools without messages, 9 with', () => {
    expect(selectTools(ALL_TOOLS, accessFromToolsets(['inbox'], false))).toHaveLength(6);
    expect(selectTools(ALL_TOOLS, accessFromToolsets(['inbox'], true))).toHaveLength(9);
  });

  it('events toolset has 4 tools', () => {
    expect(selectTools(ALL_TOOLS, accessFromToolsets(['events'], false))).toHaveLength(4);
  });

  it('full access without messages hides the 3 message-content tools', () => {
    const names = selectTools(ALL_TOOLS, fullAccess(false)).map((t) => t.name);
    expect(names).toHaveLength(19);
    expect(names).not.toContain('couchers_get_host_request_messages');
    expect(names).not.toContain('couchers_get_chat_messages');
    expect(names).not.toContain('couchers_search_messages');
  });
});

describe('input validation', () => {
  it('rejects non-numeric ids with a structured validation_error', async () => {
    const { result } = await run('couchers_get_event', { event_id: 'abc' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.body.error.category).toBe('validation_error');
  });

  it('rejects page sizes above 50', async () => {
    const { result } = await run('couchers_list_host_requests', { page_size: 51 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.body.error.category).toBe('validation_error');
  });

  it('requires exactly one of community_id/user_id for public trips', async () => {
    const both = await run('couchers_list_public_trips', { community_id: '1', user_id: '2' });
    expect(both.result.ok).toBe(false);
    const neither = await run('couchers_list_public_trips', {});
    expect(neither.result.ok).toBe(false);
  });

  it('requires one of from/to for references', async () => {
    const { result } = await run('couchers_list_references', {});
    expect(result.ok).toBe(false);
  });
});

describe('pagination', () => {
  it('passes the upstream page token through an opaque cursor', async () => {
    const first = await run('couchers_list_host_requests', {});
    expect(first.result.ok).toBe(true);
    if (!first.result.ok) return;
    const cursor = first.result.envelope.page?.next_cursor;
    expect(typeof cursor).toBe('string');

    const second = await run('couchers_list_host_requests', { cursor });
    const call = second.gateway.calls.find((c) => c.method.endsWith('ListHostRequests'));
    expect((call?.request as Loose).pageToken).toBe('tok-2');
  });

  it('rejects cursors minted for different filters', async () => {
    const first = await run('couchers_list_host_requests', { only_active: true });
    if (!first.result.ok) throw new Error('expected ok');
    const cursor = first.result.envelope.page?.next_cursor;
    const second = await run('couchers_list_host_requests', { only_active: false, cursor });
    expect(second.result.ok).toBe(false);
    if (!second.result.ok) expect(second.result.body.error.category).toBe('validation_error');
  });
});

describe('minimal projection & privacy (PDF §6.3)', () => {
  it('couchers_get_user omits name, contact details, coordinates and avatar URLs', async () => {
    const { result } = await run('couchers_get_user', { user: 'friendo' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const json = JSON.stringify(result.envelope);
    expect(json).not.toContain(CANARY);
    expect(json).not.toContain('avatar');
    expect(json).not.toContain('41.15');
    const data = result.envelope.data as Loose;
    expect(data.user.username).toBe('friendo');
    expect(data.user.about_place).toBeUndefined();
  });

  it('include_home reveals the home section on demand', async () => {
    const { result } = await run('couchers_get_user', { user: 'friendo', include_home: true });
    if (!result.ok) throw new Error('expected ok');
    expect((result.envelope.data as Loose).user.about_place).toBe('A flat');
  });

  it('flags truncation when free text exceeds the field cap', async () => {
    const { result } = await run('couchers_get_user', { user: 'friendo' });
    if (!result.ok) throw new Error('expected ok');
    expect(result.envelope.truncated).toBe(true);
    const data = result.envelope.data as Loose;
    expect(data.user.about_me.length).toBeLessThanOrEqual(8193);
  });

  it('couchers_ping omits the member name', async () => {
    const { result } = await run('couchers_ping', {});
    if (!result.ok) throw new Error('expected ok');
    expect(JSON.stringify(result.envelope)).not.toContain(CANARY);
    expect((result.envelope.data as Loose).unseen.notification_count).toBe(3);
  });

  it('account info redacts email and phone by default', async () => {
    const redacted = await run('couchers_get_account_info', {});
    if (!redacted.result.ok) throw new Error('expected ok');
    const account = (redacted.result.envelope.data as Loose).account;
    expect(account.email).toBeUndefined();
    expect(account.phone).toBeUndefined();

    const included = await run('couchers_get_account_info', { include_contact: true });
    if (!included.result.ok) throw new Error('expected ok');
    expect((included.result.envelope.data as Loose).account.email).toBe('tester@example.org');
  });
});

describe('message content gating', () => {
  it('omits latest_message when message content is disabled', async () => {
    const { result } = await run('couchers_list_host_requests', {}, undefined, false);
    if (!result.ok) throw new Error('expected ok');
    const requests = (result.envelope.data as Loose).host_requests;
    expect(requests[0].latest_message).toBeUndefined();
  });

  it('includes latest_message when enabled', async () => {
    const { result } = await run('couchers_list_host_requests', {}, undefined, true);
    if (!result.ok) throw new Error('expected ok');
    const requests = (result.envelope.data as Loose).host_requests;
    expect(requests[0].latest_message.text).toContain(CANARY);
  });
});

describe('error mapping through tools', () => {
  it('maps NOT_FOUND to a structured tool error', async () => {
    const { result } = await run(
      'couchers_get_host_request',
      { host_request_id: '9999' },
      {
        '/org.couchers.api.requests.Requests/GetHostRequest': () =>
          new RpcError(status.NOT_FOUND, 'x'),
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.body.error.category).toBe('not_found');
      expect(result.body.error.guidance).toBeTruthy();
    }
  });

  it('maps UNAUTHENTICATED to auth_error without leaking details', async () => {
    const { result } = await run(
      'couchers_ping',
      {},
      {
        '/org.couchers.api.core.API/Ping': () =>
          new RpcError(status.UNAUTHENTICATED, 'x', 'bad token abc123'),
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.body.error.category).toBe('auth_error');
      expect(JSON.stringify(result.body)).not.toContain('abc123');
    }
  });
});

describe('alternate tool paths', () => {
  it('couchers_list_friends hydrates ids on demand', async () => {
    const { result, gateway } = await run('couchers_list_friends', { hydrate: true });
    if (!result.ok) throw new Error('expected ok');
    const data = result.envelope.data as Loose;
    expect(data.total).toBe(2);
    expect(data.friends).toHaveLength(2);
    expect(gateway.calls.some((c) => c.method.endsWith('GetLiteUsers'))).toBe(true);
  });

  it('couchers_get_lite_users reports not-found entries', async () => {
    const { result } = await run('couchers_get_lite_users', { users: ['friendo', 'ghost'] });
    if (!result.ok) throw new Error('expected ok');
    const data = result.envelope.data as Loose;
    expect(data.users).toHaveLength(1);
    expect(data.not_found).toEqual(['ghost']);
  });

  it('couchers_list_communities resolves user communities by numeric id', async () => {
    const { result, gateway } = await run('couchers_list_communities', { user_id: '0' });
    if (!result.ok) throw new Error('expected ok');
    const call = gateway.calls.find((c) => c.method.endsWith('ListUserCommunities'));
    expect((call?.request as Loose).userId).toBe(0);
    expect((result.envelope.data as Loose).communities).toHaveLength(1);
  });

  it('couchers_list_communities rejects out-of-range ids', async () => {
    const { result } = await run('couchers_list_communities', { user_id: '9999999999999999999' });
    expect(result.ok).toBe(false);
  });

  it('couchers_list_public_trips lists trips by user', async () => {
    const { result, gateway } = await run('couchers_list_public_trips', { user_id: '1002' });
    if (!result.ok) throw new Error('expected ok');
    expect(gateway.calls.some((c) => c.method.endsWith('ListPublicTripsByUser'))).toBe(true);
    expect((result.envelope.data as Loose).public_trips).toHaveLength(1);
  });

  it('message threads project group chats and skip unknown shapes', async () => {
    const { result } = await run(
      'couchers_list_message_threads',
      {},
      {
        '/org.couchers.api.conversations.Conversations/ListMessageThreads': () =>
          ListMessageThreadsRes.fromPartial({
            threads: [
              {
                thread: {
                  $case: 'groupChat',
                  groupChat: {
                    groupChatId: '6001',
                    title: 'Chat',
                    memberUserIds: ['1001'],
                    adminUserIds: [],
                    latestMessage: {
                      messageId: '1',
                      authorUserId: '1001',
                      content: { $case: 'chatCreated', chatCreated: {} },
                    },
                  },
                },
              },
              { thread: undefined },
            ],
            nextPageToken: '',
          }),
      },
    );
    if (!result.ok) throw new Error('expected ok');
    const threads = (result.envelope.data as Loose).threads;
    expect(threads).toHaveLength(1);
    expect(threads[0].kind).toBe('group_chat');
  });

  it('system messages render as labels, not member text', async () => {
    const { result } = await run(
      'couchers_get_chat_messages',
      { group_chat_id: '6001' },
      {
        '/org.couchers.api.conversations.Conversations/GetGroupChatMessages': () =>
          GetGroupChatMessagesRes.fromPartial({
            messages: [
              {
                messageId: '1',
                authorUserId: '1001',
                content: { $case: 'hostRequestStatusChanged', hostRequestStatusChanged: {} },
              },
            ],
            lastMessageId: '1',
            noMore: true,
          }),
      },
    );
    if (!result.ok) throw new Error('expected ok');
    const messages = (result.envelope.data as Loose).messages;
    expect(messages[0].text).toBe('[host request status changed]');
  });
});

describe('int64 identifiers', () => {
  it('keeps identifiers as strings end to end', async () => {
    const { result } = await run('couchers_get_host_request', { host_request_id: IDS.hostRequest });
    if (!result.ok) throw new Error('expected ok');
    const data = result.envelope.data as Loose;
    expect(typeof data.host_request.host_request_id).toBe('string');
    expect(data.host_request.host_request_id).toBe(IDS.hostRequest);
  });
});
