import { z } from 'zod';
import type { LiteUserRes } from '../gen/api.js';
import { defineTool } from './define-tool.js';
import {
  accountSchema,
  friendRequestSchema,
  identitySchema,
  profileSchema,
  projectAccount,
  projectFriendRequest,
  projectIdentity,
  projectProfile,
  projectSummary,
  userSummarySchema,
} from './projections/users.js';
import { flag, int, MAX_PAGE_SIZE, pagination, str, userRef } from './schemas.js';

const PING = '/org.couchers.api.core.API/Ping';
const ACCOUNT = '/org.couchers.api.account.Account/GetAccountInfo';
const GET_USER = '/org.couchers.api.core.API/GetUser';
const LITE_USERS = '/org.couchers.api.core.API/GetLiteUsers';
const FRIENDS = '/org.couchers.api.core.API/ListFriends';
const FRIEND_REQUESTS = '/org.couchers.api.core.API/ListFriendRequests';

const ping = defineTool({
  name: 'couchers_ping',
  title: 'Current user and unread counts',
  description:
    'Get the signed-in Couchers member and their counts of unread messages, host requests, friend requests and notifications.',
  toolset: 'profiles',
  methods: [PING],
  input: z.strictObject({}),
  output: z.strictObject({
    user: identitySchema,
    unseen: z.strictObject({
      messages: int,
      sent_host_requests: int,
      received_host_requests: int,
      hosting_requests: int,
      surfing_requests: int,
      public_trip_offers: int,
      notifications: int,
    }),
    pending_friend_requests: int,
  }),
  async handler(_input, { rpc, text }) {
    const r = await rpc.call(PING, {});
    if (!r.user) throw new Error('Ping response without user');
    return {
      data: {
        user: projectIdentity(r.user, text),
        unseen: {
          messages: r.unseenMessageCount,
          sent_host_requests: r.unseenSentHostRequestCount,
          received_host_requests: r.unseenReceivedHostRequestCount,
          hosting_requests: r.unseenHostingHostRequestCount,
          surfing_requests: r.unseenSurfingHostRequestCount,
          public_trip_offers: r.unseenPublicTripOfferCount,
          notifications: r.unseenNotificationCount,
        },
        pending_friend_requests: r.pendingFriendRequestCount,
      },
    };
  },
});

const getAccountInfo = defineTool({
  name: 'couchers_get_account_info',
  title: 'Account info',
  description:
    'Get account settings of the signed-in member: timezone, language, profile completion and verification. Email and phone are omitted unless include_contact is true.',
  toolset: 'profiles',
  methods: [ACCOUNT],
  input: z.strictObject({
    include_contact: flag('Include email and phone. Set only when the user asks for them.'),
  }),
  output: accountSchema,
  async handler(input, { rpc, text }) {
    return { data: projectAccount(await rpc.call(ACCOUNT, {}), text, input.include_contact) };
  },
});

const getUser = defineTool({
  name: 'couchers_get_user',
  title: 'Member profile',
  description:
    'Get a member profile by username or ID: hosting and meetup status, languages, references count and a shortened bio. Set include_home for hosting details.',
  toolset: 'profiles',
  methods: [GET_USER],
  input: z.strictObject({
    user: userRef.describe('Username or numeric user ID'),
    include_home: flag('Include hosting details such as sleeping arrangement and house rules'),
  }),
  output: profileSchema,
  async handler(input, { rpc, text }) {
    const user = await rpc.call(GET_USER, { user: input.user });
    return { data: projectProfile(user, text, input.include_home) };
  },
});

const lookupSchema = z.strictObject({
  query: str,
  found: z.boolean(),
  user: userSummarySchema.optional(),
});

const getLiteUsers = defineTool({
  name: 'couchers_get_lite_users',
  title: 'Resolve members',
  description:
    'Resolve up to 50 user IDs or usernames to short summaries in one call. Prefer this over repeated couchers_get_user calls.',
  toolset: 'profiles',
  methods: [LITE_USERS],
  input: z.strictObject({
    users: z.array(userRef).min(1).max(MAX_PAGE_SIZE).describe('User IDs or usernames'),
  }),
  output: z.strictObject({ results: z.array(lookupSchema) }),
  async handler(input, { rpc, text }) {
    const r = await rpc.call(LITE_USERS, { users: [...new Set(input.users)] });
    const results = text.cap(r.responses, MAX_PAGE_SIZE, 'results').map((res, i) => {
      const p = `results[${i}]`;
      const query = text.line(res.query, `${p}.query`, 64);
      return res.resp?.$case === 'user'
        ? { query, found: true, user: projectSummary(res.resp.user, text, p) }
        : { query, found: false };
    });
    return { data: { results }, count: results.length };
  },
});

const listFriends = defineTool({
  name: 'couchers_list_friends',
  title: 'List friends',
  description: "List the signed-in member's friends. Set hydrate to include names and cities.",
  toolset: 'profiles',
  methods: [FRIENDS, LITE_USERS],
  paged: true,
  input: z.strictObject({
    hydrate: flag('Include a short summary for each friend'),
    ...pagination(),
  }),
  output: z.strictObject({
    friends: z.array(z.strictObject({ user_id: str, user: userSummarySchema.optional() })),
  }),
  async handler(input, { rpc, text, pager }) {
    const { userIds } = await rpc.call(FRIENDS, {});
    const offset = Number(pager.token || 0);
    const ids = userIds.slice(offset, offset + input.page_size);
    const end = offset + ids.length;
    const found = new Map<string, LiteUserRes['resp']>();
    if (input.hydrate && ids.length > 0) {
      const { responses } = await rpc.call(LITE_USERS, { users: ids });
      for (const r of responses) found.set(r.query, r.resp);
    }
    return {
      data: {
        friends: ids.map((id, i) => {
          const resp = found.get(id);
          return {
            user_id: id,
            user:
              resp?.$case === 'user' ? projectSummary(resp.user, text, `friends[${i}]`) : undefined,
          };
        }),
      },
      page: pager.next(end < userIds.length ? String(end) : '', { total: userIds.length }),
      count: ids.length,
    };
  },
});

const listFriendRequests = defineTool({
  name: 'couchers_list_friend_requests',
  title: 'List friend requests',
  description: 'List pending friend requests the signed-in member has sent and received.',
  toolset: 'profiles',
  methods: [FRIEND_REQUESTS],
  input: z.strictObject({}),
  output: z.strictObject({
    sent: z.array(friendRequestSchema),
    received: z.array(friendRequestSchema),
    total_sent: int,
    total_received: int,
  }),
  async handler(_input, { rpc, text }) {
    const r = await rpc.call(FRIEND_REQUESTS, {});
    return {
      data: {
        sent: text.cap(r.sent, MAX_PAGE_SIZE, 'sent').map(projectFriendRequest),
        received: text.cap(r.received, MAX_PAGE_SIZE, 'received').map(projectFriendRequest),
        total_sent: r.sent.length,
        total_received: r.received.length,
      },
      count: r.sent.length + r.received.length,
    };
  },
});

export const coreTools = [
  ping,
  getAccountInfo,
  getUser,
  getLiteUsers,
  listFriends,
  listFriendRequests,
];
