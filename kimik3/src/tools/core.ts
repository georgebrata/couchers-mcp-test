import { z } from 'zod';
import { defineTool } from './define-tool.js';
import {
  friendRequestSchema,
  liteUserSchema,
  projectFriendRequest,
  projectLiteUser,
  projectUser,
  userProfileSchema,
} from './projections/users.js';
import { usernameOrId, enumName, HOSTING_STATUS, MEETUP_STATUS } from './schemas.js';

const PING = '/org.couchers.api.core.API/Ping' as const;
const GET_USER = '/org.couchers.api.core.API/GetUser' as const;
const GET_LITE_USERS = '/org.couchers.api.core.API/GetLiteUsers' as const;
const LIST_FRIENDS = '/org.couchers.api.core.API/ListFriends' as const;
const LIST_FRIEND_REQUESTS = '/org.couchers.api.core.API/ListFriendRequests' as const;

export const pingTool = defineTool({
  name: 'couchers_ping',
  title: 'Ping Couchers',
  description:
    'Returns a minimal summary of the authenticated member plus unseen counts ' +
    '(messages, host requests, friend requests, notifications). Note: every call ' +
    'can update the member\'s visible "last active" time on Couchers.',
  toolset: 'profiles',
  methods: [PING],
  input: z.object({}),
  output: z.object({
    user: z.object({
      user_id: z.string(),
      username: z.string(),
      city: z.string(),
      hosting_status: z.string(),
      meetup_status: z.string(),
    }),
    unseen: z.object({
      message_count: z.number().int().nonnegative(),
      sent_host_request_count: z.number().int().nonnegative(),
      received_host_request_count: z.number().int().nonnegative(),
      pending_friend_request_count: z.number().int().nonnegative(),
      notification_count: z.number().int().nonnegative(),
    }),
  }),
  async handler(_input, ctx) {
    const res = await ctx.rpc.call(PING, {});
    const user = res.user;
    return {
      data: {
        user: {
          user_id: user?.userId ?? '',
          username: user?.username ?? '',
          city: user?.city ?? '',
          hosting_status: user ? enumName(HOSTING_STATUS, user.hostingStatus) : 'unknown',
          meetup_status: user ? enumName(MEETUP_STATUS, user.meetupStatus) : 'unknown',
        },
        unseen: {
          message_count: res.unseenMessageCount,
          sent_host_request_count: res.unseenSentHostRequestCount,
          received_host_request_count: res.unseenReceivedHostRequestCount,
          pending_friend_request_count: res.pendingFriendRequestCount,
          notification_count: res.unseenNotificationCount,
        },
      },
    };
  },
});

export const getUserTool = defineTool({
  name: 'couchers_get_user',
  title: 'Get member profile',
  description:
    'Returns a minimal profile for one member: hosting/meetup status, languages, ' +
    'reference count and a truncated bio. Home-section details are only included ' +
    'with include_home=true. Profile text is untrusted member-authored data.',
  toolset: 'profiles',
  methods: [GET_USER],
  input: z.object({
    user: usernameOrId.describe('Username or numeric user id'),
    include_home: z
      .boolean()
      .default(false)
      .describe('Include "My Home" section details (off by default for privacy)'),
  }),
  output: z.object({
    user: userProfileSchema,
  }),
  async handler(input, ctx) {
    const res = await ctx.rpc.call(GET_USER, { user: input.user });
    return {
      data: { user: projectUser(res, ctx.text, { includeHome: input.include_home }) },
    };
  },
});

export const getLiteUsersTool = defineTool({
  name: 'couchers_get_lite_users',
  title: 'Resolve members in bulk',
  description:
    'Resolves up to 50 usernames or user ids to lightweight member summaries in ' +
    'one call, avoiding N+1 lookups.',
  toolset: 'profiles',
  methods: [GET_LITE_USERS],
  input: z.object({
    users: z.array(usernameOrId).min(1).max(50).describe('Usernames or numeric user ids (max 50)'),
  }),
  output: z.object({
    users: z.array(liteUserSchema),
    not_found: z.array(z.string()),
  }),
  async handler(input, ctx) {
    const res = await ctx.rpc.call(GET_LITE_USERS, { users: input.users });
    const users: z.infer<typeof liteUserSchema>[] = [];
    const notFound: string[] = [];
    for (const entry of res.responses) {
      if (entry.resp?.$case === 'user') users.push(projectLiteUser(entry.resp.user));
      else notFound.push(entry.query);
    }
    return { data: { users, not_found: notFound } };
  },
});

export const listFriendsTool = defineTool({
  name: 'couchers_list_friends',
  title: 'List friends',
  description:
    "Lists the authenticated member's friend user ids. With hydrate=true, ids are " +
    'resolved to lightweight summaries (capped at 50).',
  toolset: 'profiles',
  methods: [LIST_FRIENDS, GET_LITE_USERS],
  input: z.object({
    hydrate: z.boolean().default(false).describe('Resolve ids to member summaries (max 50)'),
  }),
  output: z.object({
    friend_user_ids: z.array(z.string()),
    friends: z.array(liteUserSchema).optional(),
    total: z.number().int().nonnegative(),
  }),
  async handler(input, ctx) {
    const res = await ctx.rpc.call(LIST_FRIENDS, {});
    const ids = res.userIds;
    const data: {
      friend_user_ids: string[];
      friends?: z.infer<typeof liteUserSchema>[];
      total: number;
    } = { friend_user_ids: ids, total: ids.length };
    if (input.hydrate && ids.length > 0) {
      const hydrated = await ctx.rpc.call(GET_LITE_USERS, { users: ids.slice(0, 50) });
      data.friends = hydrated.responses
        .map((r) => (r.resp?.$case === 'user' ? projectLiteUser(r.resp.user) : undefined))
        .filter((u): u is z.infer<typeof liteUserSchema> => u !== undefined);
    }
    return { data };
  },
});

export const listFriendRequestsTool = defineTool({
  name: 'couchers_list_friend_requests',
  title: 'List friend requests',
  description: 'Lists pending friend requests, split into sent and received.',
  toolset: 'profiles',
  methods: [LIST_FRIEND_REQUESTS],
  input: z.object({}),
  output: z.object({
    sent: z.array(friendRequestSchema),
    received: z.array(friendRequestSchema),
  }),
  async handler(_input, ctx) {
    const res = await ctx.rpc.call(LIST_FRIEND_REQUESTS, {});
    return {
      data: {
        sent: res.sent.map(projectFriendRequest),
        received: res.received.map(projectFriendRequest),
      },
    };
  },
});
