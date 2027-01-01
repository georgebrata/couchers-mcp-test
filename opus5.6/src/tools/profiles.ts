import * as z from 'zod/v4';
import type { GetAccountInfoRes } from '../gen/account.js';
import type {
  GetLiteUsersRes,
  ListFriendRequestsRes,
  ListFriendsRes,
  PingRes,
  User,
} from '../gen/api.js';
import type { ListPendingReferencesToWriteRes, ListReferencesRes } from '../gen/references.js';
import type { UserSearchV2Res } from '../gen/search.js';
import { pageFromToken } from '../security/envelope.js';
import { cleanOptional } from '../security/sanitize.js';
import { idSchema, pageSizeSchema, pageTokenSchema, type ToolSpec } from './define-tool.js';
import { viewLiteUser, viewUser } from './views/user.js';

const empty = z.strictObject({});

export const pingTool: ToolSpec<typeof empty, z.ZodObject> = {
  name: 'couchers_ping',
  title: 'Ping Couchers',
  description:
    'Use this when you need a cheap check that the Couchers connection works and to read unread counts for the signed-in member.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.core.API/Ping'],
  input: empty,
  output: z.strictObject({
    user_id: z.string().optional(),
    username: z.string().optional(),
    unseen_message_count: z.number(),
    unseen_notification_count: z.number(),
    pending_friend_request_count: z.number(),
  }),
  run: async (_input, ctx) => {
    const response = await ctx.gateway.call<Record<string, never>, PingRes>(
      '/org.couchers.api.core.API/Ping',
      {},
      'couchers_ping',
      ctx.signal,
    );
    return {
      data: {
        ...(response.user === undefined
          ? {}
          : { user_id: response.user.userId, username: response.user.username }),
        unseen_message_count: response.unseenMessageCount,
        unseen_notification_count: response.unseenNotificationCount,
        pending_friend_request_count: response.pendingFriendRequestCount,
      },
    };
  },
};

const accountInput = z.strictObject({
  include_contact: z.boolean().default(false),
});

export const getAccountInfoTool: ToolSpec<typeof accountInput, z.ZodObject> = {
  name: 'couchers_get_account_info',
  title: 'Get account info',
  description:
    'Use this when you need the signed-in member’s own account settings. Email and phone are returned only when include_contact is true.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.account.Account/GetAccountInfo'],
  input: accountInput,
  output: z.strictObject({
    username: z.string(),
    profile_complete: z.boolean(),
    my_home_complete: z.boolean(),
    timezone: z.string(),
    has_strong_verification: z.boolean(),
    ui_language_preference: z.string(),
    email: z.string().optional(),
    display_phone: z.string().optional(),
    phone_verified: z.boolean().optional(),
  }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, never>, GetAccountInfoRes>(
      '/org.couchers.api.account.Account/GetAccountInfo',
      {},
      'couchers_get_account_info',
      ctx.signal,
    );
    return {
      data: {
        username: response.username,
        profile_complete: response.profileComplete,
        my_home_complete: response.myHomeComplete,
        timezone: response.timezone,
        has_strong_verification: response.hasStrongVerification,
        ui_language_preference: response.uiLanguagePreference,
        ...(input.include_contact
          ? {
              email: response.email,
              display_phone: response.displayPhone,
              phone_verified: response.phoneVerified,
            }
          : {}),
      },
    };
  },
};

const getUserInput = z.strictObject({
  user: z.string().min(1),
  include_details: z.boolean().default(false),
  include_home: z.boolean().default(false),
});

export const getUserTool: ToolSpec<typeof getUserInput, z.ZodObject> = {
  name: 'couchers_get_user',
  title: 'Get user profile',
  description:
    'Use this when you need one Couchers profile by username or user id. Coordinates are never returned. Extra profile and home text require the matching include flags.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.core.API/GetUser'],
  input: getUserInput,
  output: z.strictObject({
    user_id: z.string(),
    is_ghost: z.boolean(),
    username: z.string().optional(),
    name: z.string().optional(),
    city: z.string().optional(),
    hometown: z.string().optional(),
    timezone: z.string().optional(),
    verification: z.number().optional(),
    community_standing: z.number().optional(),
    num_references: z.number().optional(),
    joined: z.string().optional(),
    last_active: z.string().optional(),
    hosting_status: z.string().optional(),
    meetup_status: z.string().optional(),
    about_me: z.string().optional(),
    things_i_like: z.string().optional(),
    regions_visited: z.array(z.string()).optional(),
    regions_lived: z.array(z.string()).optional(),
    friends: z.string().optional(),
    has_strong_verification: z.boolean().optional(),
    age: z.number().optional(),
    gender: z.string().optional(),
    pronouns: z.string().optional(),
    occupation: z.string().optional(),
    education: z.string().optional(),
    about_place: z.string().optional(),
    additional_information: z.string().optional(),
    house_rules: z.string().optional(),
    sleeping_details: z.string().optional(),
    area: z.string().optional(),
    other_host_info: z.string().optional(),
  }),
  run: async (input, ctx) => {
    const user = await ctx.gateway.call<{ user: string }, User>(
      '/org.couchers.api.core.API/GetUser',
      { user: input.user },
      'couchers_get_user',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: viewUser(
        user,
        { includeDetails: input.include_details, includeHome: input.include_home },
        truncated,
      ),
      truncated_fields: truncated,
    };
  },
};

const liteInput = z.strictObject({
  users: z.array(z.string().min(1)).min(1).max(50),
});

export const getLiteUsersTool: ToolSpec<typeof liteInput, z.ZodObject> = {
  name: 'couchers_get_lite_users',
  title: 'Get lite users',
  description: 'Use this when you need short profile cards for up to 50 usernames or user ids.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.core.API/GetLiteUsers'],
  input: liteInput,
  output: z.strictObject({
    users: z.array(
      z.strictObject({
        query: z.string(),
        found: z.boolean(),
        user_id: z.string().optional(),
        is_ghost: z.boolean().optional(),
        username: z.string().optional(),
        name: z.string().optional(),
        city: z.string().optional(),
        has_strong_verification: z.boolean().optional(),
      }),
    ),
  }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<{ users: string[] }, GetLiteUsersRes>(
      '/org.couchers.api.core.API/GetLiteUsers',
      { users: input.users },
      'couchers_get_lite_users',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        users: response.responses.map((item, index) => {
          if (item.resp?.$case !== 'user') {
            return { query: item.query, found: false };
          }
          return {
            query: item.query,
            found: true,
            ...viewLiteUser(item.resp.value, truncated, `data.users.${index}`),
          };
        }),
      },
      truncated_fields: truncated,
    };
  },
};

const friendsInput = z.strictObject({
  hydrate: z.boolean().default(false),
});

export const listFriendsTool: ToolSpec<typeof friendsInput, z.ZodObject> = {
  name: 'couchers_list_friends',
  title: 'List friends',
  description:
    'Use this when you need the signed-in member’s friend user ids. Set hydrate to also load the first 50 lite profiles.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.core.API/ListFriends', '/org.couchers.api.core.API/GetLiteUsers'],
  input: friendsInput,
  output: z.strictObject({
    user_ids: z.array(z.string()),
    users: z
      .array(
        z.strictObject({
          user_id: z.string(),
          is_ghost: z.boolean(),
          username: z.string(),
          name: z.string().optional(),
          city: z.string(),
          has_strong_verification: z.boolean(),
        }),
      )
      .optional(),
  }),
  run: async (input, ctx) => {
    const friends = await ctx.gateway.call<Record<string, never>, ListFriendsRes>(
      '/org.couchers.api.core.API/ListFriends',
      {},
      'couchers_list_friends',
      ctx.signal,
    );
    if (!input.hydrate || friends.userIds.length === 0) {
      return { data: { user_ids: friends.userIds } };
    }
    const truncated: string[] = [];
    const lite = await ctx.gateway.call<{ users: string[] }, GetLiteUsersRes>(
      '/org.couchers.api.core.API/GetLiteUsers',
      { users: friends.userIds.slice(0, 50) },
      'couchers_list_friends',
      ctx.signal,
    );
    return {
      data: {
        user_ids: friends.userIds,
        users: lite.responses.flatMap((item, index) =>
          item.resp?.$case === 'user'
            ? [viewLiteUser(item.resp.value, truncated, `data.users.${index}`)]
            : [],
        ),
      },
      truncated_fields: truncated,
    };
  },
};

export const listFriendRequestsTool: ToolSpec<typeof empty, z.ZodObject> = {
  name: 'couchers_list_friend_requests',
  title: 'List friend requests',
  description:
    'Use this when you need pending friend requests sent or received by the signed-in member.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.core.API/ListFriendRequests'],
  input: empty,
  output: z.strictObject({
    sent: z.array(
      z.strictObject({
        friend_request_id: z.string(),
        user_id: z.string(),
        state: z.string(),
      }),
    ),
    received: z.array(
      z.strictObject({
        friend_request_id: z.string(),
        user_id: z.string(),
        state: z.string(),
      }),
    ),
  }),
  run: async (_input, ctx) => {
    const response = await ctx.gateway.call<Record<string, never>, ListFriendRequestsRes>(
      '/org.couchers.api.core.API/ListFriendRequests',
      {},
      'couchers_list_friend_requests',
      ctx.signal,
    );
    const mapReq = (item: ListFriendRequestsRes['sent'][number]) => ({
      friend_request_id: item.friendRequestId,
      user_id: item.userId,
      state: item.state,
    });
    return { data: { sent: response.sent.map(mapReq), received: response.received.map(mapReq) } };
  },
};

const searchInput = z.strictObject({
  query: z.string().optional(),
  query_name_only: z.boolean().default(false),
  bounding_box: z
    .strictObject({
      lat_min: z.number(),
      lat_max: z.number(),
      lng_min: z.number(),
      lng_max: z.number(),
    })
    .optional(),
  hosting_status: z.array(z.string()).default([]),
  meetup_status: z.array(z.string()).default([]),
  guests: z.number().int().optional(),
  accepts_pets: z.boolean().optional(),
  accepts_kids: z.boolean().optional(),
  wheelchair_accessible: z.boolean().optional(),
  last_minute: z.boolean().optional(),
  only_with_references: z.boolean().default(false),
  only_with_strong_verification: z.boolean().default(false),
  same_gender_only: z.boolean().default(false),
  page_size: pageSizeSchema(10, 50),
  page_token: pageTokenSchema,
});

export const searchUsersTool: ToolSpec<typeof searchInput, z.ZodObject> = {
  name: 'couchers_search_users',
  title: 'Search users',
  description:
    'Use this when you need to search Couchers members. Location filters accept only a bounding box. Couchers logs user searches.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.search.Search/UserSearchV2'],
  input: searchInput,
  output: z.strictObject({
    users: z.array(
      z.strictObject({
        user_id: z.string(),
        username: z.string(),
        name: z.string().optional(),
        city: z.string(),
        profile_snippet: z.string().optional(),
        num_references: z.number(),
        hosting_status: z.string(),
        meetup_status: z.string(),
        has_strong_verification: z.boolean(),
      }),
    ),
    total_items: z.number(),
  }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, unknown>, UserSearchV2Res>(
      '/org.couchers.api.search.Search/UserSearchV2',
      {
        exactlyUserIds: [],
        query: input.query,
        queryNameOnly: input.query_name_only,
        hostingStatusFilter: input.hosting_status,
        smokingLocationFilter: [],
        sleepingArrangementFilter: [],
        parkingDetailsFilter: [],
        meetupStatusFilter: input.meetup_status,
        languageAbilityFilter: [],
        guests: input.guests,
        onlyWithReferences: input.only_with_references,
        onlyWithStrongVerification: input.only_with_strong_verification,
        lastMinute: input.last_minute,
        acceptsPets: input.accepts_pets,
        acceptsKids: input.accepts_kids,
        wheelchairAccessible: input.wheelchair_accessible,
        sameGenderOnly: input.same_gender_only,
        pageSize: input.page_size,
        pageToken: input.page_token,
        ...(input.bounding_box === undefined
          ? {}
          : {
              searchIn: {
                $case: 'searchInRectangle',
                value: {
                  latMin: input.bounding_box.lat_min,
                  latMax: input.bounding_box.lat_max,
                  lngMin: input.bounding_box.lng_min,
                  lngMax: input.bounding_box.lng_max,
                },
              },
            }),
      },
      'couchers_search_users',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        users: response.results.map((user, index) => ({
          user_id: user.userId,
          username: user.username,
          name: cleanOptional(user.name, 'list', `data.users.${index}.name`, truncated),
          city: user.city,
          profile_snippet: cleanOptional(
            user.profileSnippet,
            'list',
            `data.users.${index}.profile_snippet`,
            truncated,
          ),
          num_references: user.numReferences,
          hosting_status: user.hostingStatus,
          meetup_status: user.meetupStatus,
          has_strong_verification: user.hasStrongVerification,
        })),
        total_items: response.totalItems,
      },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

const referencesInput = z
  .strictObject({
    from_user_id: idSchema.optional(),
    to_user_id: idSchema.optional(),
    reference_type: z.array(z.string()).default([]),
    page_size: pageSizeSchema(20, 50),
    page_token: pageTokenSchema,
  })
  .refine((value) => value.from_user_id !== undefined || value.to_user_id !== undefined, {
    message: 'Provide from_user_id, to_user_id, or both',
  });

export const listReferencesTool: ToolSpec<z.ZodObject, z.ZodObject> = {
  name: 'couchers_list_references',
  title: 'List references',
  description:
    'Use this when you need references written by or about a member. Provide at least one user id.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.references.References/ListReferences'],
  input: referencesInput,
  output: z.strictObject({
    references: z.array(
      z.strictObject({
        reference_id: z.string(),
        from_user_id: z.string(),
        to_user_id: z.string(),
        reference_type: z.string(),
        text: z.string().optional(),
        written_time: z.string().optional(),
      }),
    ),
  }),
  run: async (input, ctx) => {
    const parsed = referencesInput.parse(input);
    const response = await ctx.gateway.call<Record<string, unknown>, ListReferencesRes>(
      '/org.couchers.api.references.References/ListReferences',
      {
        fromUserId: parsed.from_user_id ?? '0',
        toUserId: parsed.to_user_id ?? '0',
        referenceTypeFilter: parsed.reference_type,
        pageSize: parsed.page_size,
        pageToken: parsed.page_token,
      },
      'couchers_list_references',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        references: response.references.map((item, index) => ({
          reference_id: item.referenceId,
          from_user_id: item.fromUserId,
          to_user_id: item.toUserId,
          reference_type: item.referenceType,
          text: cleanOptional(item.text, 'reference', `data.references.${index}.text`, truncated),
          ...(item.writtenTime === undefined ? {} : { written_time: item.writtenTime }),
        })),
      },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

export const listPendingReferencesTool: ToolSpec<typeof empty, z.ZodObject> = {
  name: 'couchers_list_pending_references',
  title: 'List pending references',
  description:
    'Use this when you need stays for which the signed-in member still owes a reference.',
  toolset: 'profiles',
  rpcs: ['/org.couchers.api.references.References/ListPendingReferencesToWrite'],
  input: empty,
  output: z.strictObject({
    pending: z.array(
      z.strictObject({
        host_request_id: z.string(),
        reference_type: z.string(),
        time_expires: z.string().optional(),
      }),
    ),
  }),
  run: async (_input, ctx) => {
    const response = await ctx.gateway.call<Record<string, never>, ListPendingReferencesToWriteRes>(
      '/org.couchers.api.references.References/ListPendingReferencesToWrite',
      {},
      'couchers_list_pending_references',
      ctx.signal,
    );
    return {
      data: {
        pending: response.pendingReferences.map((item) => ({
          host_request_id: item.hostRequestId,
          reference_type: item.referenceType,
          ...(item.timeExpires === undefined ? {} : { time_expires: item.timeExpires }),
        })),
      },
    };
  },
};

export const profileTools = [
  pingTool,
  getAccountInfoTool,
  getUserTool,
  getLiteUsersTool,
  listFriendsTool,
  listFriendRequestsTool,
  searchUsersTool,
  listReferencesTool,
  listPendingReferencesTool,
];
