import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Toolset } from '../config.js';
import { publicError } from '../grpc/errors.js';
import { encodeCursor, decodeCursor } from '../security/cursor.js';
import { safeDate, safeId, safeText, untrustedEnvelope } from '../security/sanitize.js';

const M = {
  ping: '/org.couchers.api.core.API/Ping',
  account: '/org.couchers.api.account.Account/GetAccountInfo',
  user: '/org.couchers.api.core.API/GetUser',
  lite: '/org.couchers.api.core.API/GetLiteUsers',
  friends: '/org.couchers.api.core.API/ListFriends',
  friendRequests: '/org.couchers.api.core.API/ListFriendRequests',
  hostList: '/org.couchers.api.requests.Requests/ListHostRequests',
  hostGet: '/org.couchers.api.requests.Requests/GetHostRequest',
  hostMessages: '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  stays: '/org.couchers.api.requests.Requests/ListStays',
  responseRate: '/org.couchers.api.requests.Requests/GetResponseRate',
  threads: '/org.couchers.api.conversations.Conversations/ListMessageThreads',
  chatMessages: '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  messageSearch: '/org.couchers.api.conversations.Conversations/SearchMessages',
  userSearch: '/org.couchers.api.search.Search/UserSearchV2',
  eventSearch: '/org.couchers.api.search.Search/EventSearch',
  eventGet: '/org.couchers.api.events.Events/GetEvent',
  references: '/org.couchers.api.references.References/ListReferences',
  pendingReferences: '/org.couchers.api.references.References/ListPendingReferencesToWrite',
  trips: '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
  tripsByUser: '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
  communitiesMine: '/org.couchers.api.communities.Communities/ListUserCommunities',
  communitiesSearch: '/org.couchers.api.communities.Communities/SearchCommunities',
  notifications: '/org.couchers.notifications.Notifications/ListNotifications',
} as const;

const paging = {
  page_size: z.number().int().min(1).max(50).default(10),
  cursor: z.string().max(4096).optional(),
};
const id = z.string().regex(/^\d{1,30}$/, 'must be a decimal string');
const area = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    radius_km: z.number().min(1).max(100),
  })
  .strict();
const statuses = ['pending', 'accepted', 'declined', 'confirmed', 'cancelled'] as const;
const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const list = (value: unknown, key: string): unknown[] =>
  Array.isArray(asObject(value)[key]) ? (asObject(value)[key] as unknown[]) : [];
const snake = (key: string) => key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const fields = (value: unknown, names: readonly string[]): Record<string, unknown> => {
  const source = asObject(value);
  const result: Record<string, unknown> = {};
  for (const name of names) {
    const raw = source[name];
    if (typeof raw === 'string') result[snake(name)] = safeId(raw) ?? safeText(raw);
    else if (typeof raw === 'boolean' || (typeof raw === 'number' && Number.isFinite(raw)))
      result[snake(name)] = raw;
    else if (Array.isArray(raw) && raw.every((item) => typeof item === 'string'))
      result[snake(name)] = raw.slice(0, 30).map((item) => safeText(item));
    else if (raw instanceof Date) result[snake(name)] = safeDate(raw);
  }
  return result;
};
const durationSeconds = (value: unknown): number | undefined => {
  const duration = asObject(value);
  const seconds =
    typeof duration.seconds === 'string' ? Number(duration.seconds) : duration.seconds;
  const nanos = typeof duration.nanos === 'number' ? duration.nanos : 0;
  if (
    typeof seconds !== 'number' ||
    !Number.isSafeInteger(seconds) ||
    seconds < 0 ||
    !Number.isInteger(nanos) ||
    nanos < 0 ||
    nanos >= 1_000_000_000
  )
    return undefined;
  return seconds + nanos / 1_000_000_000;
};
const messageFields = (value: unknown): Record<string, unknown> => {
  const source = asObject(value);
  const content = asObject(source.content);
  const text = content.$case === 'text' ? asObject(content.text).text : undefined;
  return {
    ...fields(source, ['messageId', 'authorUserId', 'time']),
    ...(typeof text === 'string' ? { text: safeText(text) } : {}),
  };
};
export interface ToolDefinition {
  name: `couchers_${string}`;
  title: string;
  description: string;
  toolset: Toolset;
  input: z.ZodObject;
  methods: readonly string[];
  requiresMessages?: boolean;
  handler(
    gateway: ToolGateway,
    input: Record<string, unknown>,
    cursor: { token: string; depth: number },
  ): Promise<{
    data: unknown;
    next?: string | undefined;
    total?: number | undefined;
    text?: boolean | undefined;
  }>;
}

export interface ToolGateway {
  call(
    method: string,
    request: Record<string, unknown>,
    tool: string,
    signal?: AbortSignal,
    requestId?: string,
  ): Promise<unknown>;
}

function defineTool<T extends z.ZodObject>(
  spec: Omit<ToolDefinition, 'input' | 'handler'> & {
    input: T;
    handler: (
      gateway: ToolGateway,
      input: z.output<T>,
      cursor: { token: string; depth: number },
    ) => Promise<{
      data: unknown;
      next?: string | undefined;
      total?: number | undefined;
      text?: boolean | undefined;
    }>;
  },
): ToolDefinition {
  return { ...spec, handler: spec.handler };
}

const listSchemas = { page_size: paging.page_size, cursor: paging.cursor };
const USER_FIELDS = [
  'userId',
  'username',
  'name',
  'city',
  'age',
  'hasStrongVerification',
  'hostingStatus',
  'meetupStatus',
  'numReferences',
  'lastActive',
  'joined',
  'languages',
  'aboutMe',
] as const;
const EVENT_FIELDS = [
  'eventId',
  'title',
  'slug',
  'content',
  'created',
  'startTime',
  'endTime',
  'timezone',
  'creatorUserId',
  'organizer',
  'subscriber',
  'goingCount',
  'organizerCount',
  'isCancelled',
] as const;
const HOST_FIELDS = [
  'hostRequestId',
  'hostUserId',
  'surferUserId',
  'status',
  'fromDate',
  'toDate',
  'timezone',
  'hostingCity',
  'created',
  'responseDeadline',
  'isArchived',
  'publicTripId',
  'unseenMessageCount',
] as const;

export const ALL_TOOLS: readonly ToolDefinition[] = Object.freeze([
  defineTool({
    name: 'couchers_ping',
    title: 'Couchers account status',
    description: 'Read the signed-in member summary and unread counts.',
    toolset: 'profiles',
    input: z.object({}).strict(),
    methods: [M.ping],
    async handler(g) {
      const r = asObject(await g.call(M.ping, {}, 'couchers_ping'));
      return {
        data: {
          user: fields(r.user, ['userId', 'username', 'name', 'city']),
          unseen_messages: r.unseenMessageCount ?? 0,
          pending_host_requests:
            Number(r.unseenSentHostRequestCount ?? 0) +
            Number(r.unseenReceivedHostRequestCount ?? 0),
          pending_friend_requests: r.pendingFriendRequestCount ?? 0,
          unseen_notifications: r.unseenNotificationCount ?? 0,
        },
      };
    },
  }),
  defineTool({
    name: 'couchers_get_account_info',
    title: 'Get account info',
    description:
      'Read account settings. Contact fields are excluded unless include_contact is true.',
    toolset: 'profiles',
    input: z.object({ include_contact: z.boolean().default(false) }).strict(),
    methods: [M.account],
    async handler(g, i) {
      const r = asObject(await g.call(M.account, {}, 'couchers_get_account_info'));
      return {
        data: {
          ...fields(r, [
            'username',
            'profileComplete',
            'myHomeComplete',
            'phoneVerified',
            'timezone',
            'hasStrongVerification',
            'birthdateVerificationStatus',
            'uiLanguagePreference',
            'profilePublicVisibility',
          ]),
          ...(i.include_contact ? { contact: fields(r, ['email', 'displayPhone']) } : {}),
        },
      };
    },
  }),
  defineTool({
    name: 'couchers_get_user',
    title: 'Get member profile',
    description: 'Read a member profile by username or decimal ID. Home details are not returned.',
    toolset: 'profiles',
    input: z
      .object({ user: z.string().min(1).max(80), include_home: z.boolean().default(false) })
      .strict(),
    methods: [M.user],
    async handler(g, i) {
      const r = asObject(await g.call(M.user, { user: i.user }, 'couchers_get_user'));
      const data = fields(r, USER_FIELDS);
      if (i.include_home)
        data.home = fields(r.home, [
          'sleepingArrangement',
          'smokingLocation',
          'parkingDetails',
          'hostingStatus',
          'houseRules',
        ]);
      return { data, text: true };
    },
  }),
  defineTool({
    name: 'couchers_get_lite_users',
    title: 'Resolve member summaries',
    description: 'Resolve between one and fifty member IDs or usernames.',
    toolset: 'profiles',
    input: z.object({ users: z.array(z.string().min(1).max(80)).min(1).max(50) }).strict(),
    methods: [M.lite],
    async handler(g, i) {
      const r = await g.call(M.lite, { users: i.users }, 'couchers_get_lite_users');
      return {
        data: list(r, 'responses').map((item) => {
          const q = asObject(item);
          const response = asObject(q.resp);
          return {
            query: safeText(q.query),
            ...(response.user
              ? {
                  user: fields(response.user, [
                    'userId',
                    'username',
                    'name',
                    'city',
                    'age',
                    'hasStrongVerification',
                  ]),
                }
              : { not_found: true }),
          };
        }),
      };
    },
  }),
  defineTool({
    name: 'couchers_list_friends',
    title: 'List friends',
    description: 'Read friend IDs and optionally resolve the first fifty to short summaries.',
    toolset: 'profiles',
    input: z.object({ hydrate: z.boolean().default(false) }).strict(),
    methods: [M.friends, M.lite],
    async handler(g, i) {
      const r = asObject(await g.call(M.friends, {}, 'couchers_list_friends'));
      const ids = Array.isArray(r.userIds) ? (r.userIds as string[]) : [];
      let users: unknown[] = ids.slice(0, 50);
      if (i.hydrate && ids.length) {
        const hydrated = await g.call(M.lite, { users: ids.slice(0, 50) }, 'couchers_list_friends');
        users = list(hydrated, 'responses').map((item) =>
          asObject(asObject(asObject(item).resp).user),
        );
      }
      return {
        data: {
          friends: users.map((x) => fields(x, ['userId', 'username', 'name', 'city'])),
          total_available: ids.length,
          truncated: ids.length > 50,
        },
      };
    },
  }),
  defineTool({
    name: 'couchers_list_friend_requests',
    title: 'List friend requests',
    description: 'Read sent and received pending friend requests.',
    toolset: 'profiles',
    input: z.object({}).strict(),
    methods: [M.friendRequests],
    async handler(g) {
      const r = asObject(await g.call(M.friendRequests, {}, 'couchers_list_friend_requests'));
      return {
        data: {
          sent: list(r, 'sent').map((x) => fields(x, ['friendRequestId', 'userId', 'state'])),
          received: list(r, 'received').map((x) =>
            fields(x, ['friendRequestId', 'userId', 'state']),
          ),
        },
      };
    },
  }),
  defineTool({
    name: 'couchers_search_users',
    title: 'Search members',
    description:
      'Search members with a text query or a circular area no larger than 100 km. One bounded page per call.',
    toolset: 'profiles',
    input: z
      .object({
        ...listSchemas,
        query: z.string().max(200).optional(),
        name_only: z.boolean().default(false),
        area: area.optional(),
        hosting_status: z
          .array(z.enum(['can_host', 'maybe', 'cant_host']))
          .max(3)
          .default([]),
        meetup_status: z
          .array(z.enum(['wants_to_meetup', 'open_to_meetup', 'does_not_want_to_meetup']))
          .max(3)
          .default([]),
        guests: z.number().int().min(1).max(20).optional(),
        only_with_references: z.boolean().default(false),
        only_with_strong_verification: z.boolean().default(false),
        languages: z.array(z.string().length(3)).max(30).default([]),
        wheelchair_accessible: z.boolean().default(false),
        last_minute: z.boolean().default(false),
      })
      .strict()
      .refine((v) => Boolean(v.query?.trim()) || Boolean(v.area), 'provide query or area'),
    methods: [M.userSearch],
    async handler(g, i, c) {
      const req: Record<string, unknown> = {
        query: i.query,
        queryNameOnly: i.name_only,
        hostingStatusFilter: i.hosting_status.map(
          (v) => ({ can_host: 2, maybe: 3, cant_host: 4 })[v],
        ),
        meetupStatusFilter: i.meetup_status.map(
          (v) => ({ wants_to_meetup: 2, open_to_meetup: 3, does_not_want_to_meetup: 4 })[v],
        ),
        languageAbilityFilter: i.languages.map((code) => ({ code, fluency: 2 })),
        smokingLocationFilter: [],
        sleepingArrangementFilter: [],
        parkingDetailsFilter: [],
        exactlyUserIds: [],
        onlyWithReferences: i.only_with_references,
        onlyWithStrongVerification: i.only_with_strong_verification,
        wheelchairAccessible: i.wheelchair_accessible,
        lastMinute: i.last_minute,
        guests: i.guests,
        bfcSearchId: '',
        pagination: c.token ? { $case: 'pageToken', pageToken: c.token } : undefined,
      };
      if (i.area)
        req.searchIn = {
          $case: 'searchInArea',
          searchInArea: { lat: i.area.lat, lng: i.area.lng, radius: i.area.radius_km * 1000 },
        };
      const r = asObject(await g.call(M.userSearch, req, 'couchers_search_users'));
      const users = list(r, 'results').flatMap((x) => {
        const result = asObject(asObject(x).result);
        return result.$case === 'user' ? [fields(result.user, USER_FIELDS)] : [];
      });
      return {
        data: { users },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
      };
    },
  }),
  defineTool({
    name: 'couchers_list_references',
    title: 'List references',
    description: 'Read one page of references written by or about a member.',
    toolset: 'profiles',
    input: z
      .object({
        ...listSchemas,
        from_user_id: id.optional(),
        to_user_id: id.optional(),
        types: z
          .array(z.enum(['friend', 'surfed', 'hosted']))
          .max(3)
          .default([]),
      })
      .strict()
      .refine(
        (v) => Boolean(v.from_user_id || v.to_user_id),
        'from_user_id or to_user_id is required',
      ),
    methods: [M.references],
    async handler(g, i, c) {
      const r = asObject(
        await g.call(
          M.references,
          {
            fromUserId: i.from_user_id ?? '0',
            toUserId: i.to_user_id ?? '0',
            referenceTypeFilter: i.types.map((v) => ({ friend: 0, surfed: 1, hosted: 2 })[v]),
            pageSize: i.page_size,
            pageToken: c.token,
          },
          'couchers_list_references',
        ),
      );
      return {
        data: {
          references: list(r, 'references').map((x) =>
            fields(x, [
              'referenceId',
              'fromUserId',
              'toUserId',
              'referenceType',
              'text',
              'writtenTime',
            ]),
          ),
        },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
        text: true,
      };
    },
  }),
  defineTool({
    name: 'couchers_list_pending_references',
    title: 'List pending references',
    description: 'Read completed stays for which a reference can still be written.',
    toolset: 'profiles',
    input: z.object({}).strict(),
    methods: [M.pendingReferences],
    async handler(g) {
      const r = asObject(await g.call(M.pendingReferences, {}, 'couchers_list_pending_references'));
      return {
        data: {
          pending: list(r, 'pendingReferences').map((x) =>
            fields(x, ['hostRequestId', 'userId', 'fromDate', 'toDate']),
          ),
        },
      };
    },
  }),
  defineTool({
    name: 'couchers_list_host_requests',
    title: 'List host requests',
    description: 'Read one page of host request metadata without message content.',
    toolset: 'inbox',
    input: z
      .object({
        ...listSchemas,
        only_active: z.boolean().default(false),
        role: z.enum(['hosting', 'surfing']).optional(),
        archived: z.boolean().optional(),
        status: z.array(z.enum(statuses)).max(5).default([]),
        sort_by: z.enum(['last_active', 'from_date']).default('last_active'),
      })
      .strict()
      .refine(
        (v) => !(v.role && v.archived !== undefined),
        'role cannot be combined with archived',
      ),
    methods: [M.hostList],
    async handler(g, i, c) {
      const r = asObject(
        await g.call(
          M.hostList,
          {
            number: i.page_size,
            onlyActive: i.only_active,
            onlySent: i.role === 'surfing',
            onlyReceived: i.role === 'hosting',
            onlyArchived: i.archived,
            statusIn: i.status.map(
              (v) => ({ pending: 0, accepted: 1, declined: 2, confirmed: 3, cancelled: 4 })[v],
            ),
            sortBy: i.sort_by === 'from_date' ? 1 : 0,
            pageToken: c.token,
          },
          'couchers_list_host_requests',
        ),
      );
      return {
        data: { host_requests: list(r, 'hostRequests').map((x) => fields(x, HOST_FIELDS)) },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
      };
    },
  }),
  defineTool({
    name: 'couchers_get_host_request',
    title: 'Get host request',
    description: 'Read dates, status and participants for one host request.',
    toolset: 'inbox',
    input: z.object({ host_request_id: id }).strict(),
    methods: [M.hostGet],
    async handler(g, i) {
      const r = await g.call(
        M.hostGet,
        { hostRequestId: i.host_request_id },
        'couchers_get_host_request',
      );
      return { data: fields(r, HOST_FIELDS) };
    },
  }),
  defineTool({
    name: 'couchers_list_stays',
    title: 'List stays',
    description: 'Read one page of current or upcoming stays for a role.',
    toolset: 'inbox',
    input: z.object({ ...listSchemas, role: z.enum(['hosting', 'surfing']) }).strict(),
    methods: [M.stays],
    async handler(g, i, c) {
      const r = asObject(
        await g.call(
          M.stays,
          { role: i.role === 'hosting' ? 1 : 2, pageSize: i.page_size, pageToken: c.token },
          'couchers_list_stays',
        ),
      );
      return {
        data: { stays: list(r, 'hostRequests').map((x) => fields(x, HOST_FIELDS)) },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
      };
    },
  }),
  defineTool({
    name: 'couchers_get_response_rate',
    title: 'Get response rate',
    description: 'Read the response rate bucket and response-time percentiles for a member ID.',
    toolset: 'inbox',
    input: z.object({ user_id: id }).strict(),
    methods: [M.responseRate],
    async handler(g, i) {
      const r = asObject(
        await g.call(M.responseRate, { userId: i.user_id }, 'couchers_get_response_rate'),
      );
      const rate = asObject(r.responseRate);
      const detail = rate[typeof rate.$case === 'string' ? rate.$case : ''];
      const response = asObject(detail);
      const p33 = durationSeconds(response.responseTimeP33);
      const p66 = durationSeconds(response.responseTimeP66);
      return {
        data: {
          user_id: i.user_id,
          response_rate: rate.$case ?? 'unknown',
          ...(p33 === undefined ? {} : { response_time_p33_seconds: p33 }),
          ...(p66 === undefined ? {} : { response_time_p66_seconds: p66 }),
        },
      };
    },
  }),
  defineTool({
    name: 'couchers_list_message_threads',
    title: 'List message threads',
    description: 'List thread metadata without message previews.',
    toolset: 'inbox',
    input: z
      .object({
        ...listSchemas,
        categories: z
          .array(z.enum(['chats', 'hosting', 'surfing', 'my_public_trips']))
          .max(4)
          .default([]),
        archived: z.boolean().optional(),
        only_unread: z.boolean().default(false),
      })
      .strict(),
    methods: [M.threads],
    async handler(g, i, c) {
      const r = asObject(
        await g.call(
          M.threads,
          {
            pageSize: i.page_size,
            pageToken: c.token,
            categories: i.categories.map(
              (v) => ({ chats: 1, hosting: 2, surfing: 3, my_public_trips: 4 })[v],
            ),
            onlyArchived: i.archived,
            onlyUnread: i.only_unread,
          },
          'couchers_list_message_threads',
        ),
      );
      return {
        data: {
          threads: list(r, 'threads').map((x) => {
            const union = asObject(asObject(x).thread);
            if (union.$case === 'groupChat') {
              const chat = asObject(union.groupChat);
              return {
                kind: chat.isDm ? 'direct_message' : 'group_chat',
                group_chat_id: chat.groupChatId,
                title: safeText(chat.title),
                unseen_message_count: chat.unseenMessageCount,
                archived: chat.isArchived,
              };
            }
            if (union.$case === 'hostRequest')
              return {
                kind: 'host_request',
                ...fields(union.hostRequest, ['hostRequestId', 'status', 'fromDate', 'toDate']),
              };
            return { kind: 'unknown' };
          }),
        },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
      };
    },
  }),
  defineTool({
    name: 'couchers_list_notifications',
    title: 'List notifications',
    description: 'List notification metadata without private notification bodies.',
    toolset: 'inbox',
    input: z.object({ ...listSchemas, only_unread: z.boolean().default(false) }).strict(),
    methods: [M.notifications],
    async handler(g, i, c) {
      const r = asObject(
        await g.call(
          M.notifications,
          { onlyUnread: i.only_unread, pageSize: i.page_size, pageToken: c.token },
          'couchers_list_notifications',
        ),
      );
      return {
        data: {
          notifications: list(r, 'notifications').map((x) =>
            fields(x, ['notificationId', 'created', 'topic', 'action', 'title', 'isSeen']),
          ),
        },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
      };
    },
  }),
  defineTool({
    name: 'couchers_get_host_request_messages',
    title: 'Read host request messages',
    description:
      'Read opted-in message text for a host request. Member-authored text is untrusted.',
    toolset: 'inbox',
    requiresMessages: true,
    input: z
      .object({
        host_request_id: id,
        last_message_id: id.optional(),
        page_size: z.number().int().min(1).max(50).default(10),
      })
      .strict(),
    methods: [M.hostMessages],
    async handler(g, i) {
      const r = asObject(
        await g.call(
          M.hostMessages,
          {
            hostRequestId: i.host_request_id,
            lastMessageId: i.last_message_id ?? '',
            number: i.page_size,
          },
          'couchers_get_host_request_messages',
        ),
      );
      return { data: { messages: list(r, 'messages').map(messageFields) }, text: true };
    },
  }),
  defineTool({
    name: 'couchers_get_chat_messages',
    title: 'Read chat messages',
    description: 'Read opted-in group chat message text. Member-authored text is untrusted.',
    toolset: 'inbox',
    requiresMessages: true,
    input: z
      .object({
        group_chat_id: id,
        last_message_id: id.optional(),
        page_size: z.number().int().min(1).max(50).default(10),
        only_unseen: z.boolean().default(false),
      })
      .strict(),
    methods: [M.chatMessages],
    async handler(g, i) {
      const r = asObject(
        await g.call(
          M.chatMessages,
          {
            groupChatId: i.group_chat_id,
            lastMessageId: i.last_message_id ?? '',
            number: i.page_size,
            onlyUnseen: i.only_unseen,
          },
          'couchers_get_chat_messages',
        ),
      );
      return { data: { messages: list(r, 'messages').map(messageFields) }, text: true };
    },
  }),
  defineTool({
    name: 'couchers_search_messages',
    title: 'Search messages',
    description: 'Search opted-in message text. Member-authored text is untrusted.',
    toolset: 'inbox',
    requiresMessages: true,
    input: z
      .object({
        query: z.string().min(1).max(200),
        last_message_id: id.optional(),
        page_size: z.number().int().min(1).max(50).default(10),
      })
      .strict(),
    methods: [M.messageSearch],
    async handler(g, i) {
      const r = asObject(
        await g.call(
          M.messageSearch,
          { query: i.query, lastMessageId: i.last_message_id ?? '', number: i.page_size },
          'couchers_search_messages',
        ),
      );
      return {
        data: {
          results: list(r, 'results').map((x) => ({
            group_chat_id: asObject(x).groupChatId,
            message: messageFields(asObject(x).message),
          })),
        },
        text: true,
      };
    },
  }),
  defineTool({
    name: 'couchers_search_events',
    title: 'Search events',
    description: 'Search events by a text query and return one bounded page.',
    toolset: 'events',
    input: z
      .object({
        ...listSchemas,
        query: z.string().min(1).max(200),
        past: z.boolean().default(false),
        page_size: z.number().int().min(1).max(50).default(10),
      })
      .strict(),
    methods: [M.eventSearch],
    async handler(g, i, c) {
      const r = asObject(
        await g.call(
          M.eventSearch,
          {
            query: i.query,
            queryTitleOnly: false,
            past: i.past,
            subscribed: false,
            attending: false,
            organizing: false,
            myCommunities: false,
            includeCancelled: false,
            excludeAttending: false,
            pageSize: i.page_size,
            pagination: c.token ? { $case: 'pageToken', pageToken: c.token } : undefined,
          },
          'couchers_search_events',
        ),
      );
      return {
        data: { events: list(r, 'events').map((x) => fields(x, EVENT_FIELDS)) },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
        total: typeof r.totalItems === 'number' ? r.totalItems : undefined,
        text: true,
      };
    },
  }),
  defineTool({
    name: 'couchers_get_event',
    title: 'Get event',
    description: 'Read one event with bounded description text.',
    toolset: 'events',
    input: z.object({ event_id: id }).strict(),
    methods: [M.eventGet],
    async handler(g, i) {
      const r = await g.call(M.eventGet, { eventId: i.event_id }, 'couchers_get_event');
      return { data: fields(r, EVENT_FIELDS), text: true };
    },
  }),
  defineTool({
    name: 'couchers_list_public_trips',
    title: 'List public trips',
    description: 'List one page of public trips for a member or community.',
    toolset: 'events',
    input: z
      .object({
        ...listSchemas,
        selector: z.discriminatedUnion('type', [
          z.object({ type: z.literal('user'), user_id: id }).strict(),
          z.object({ type: z.literal('community'), community_id: id }).strict(),
        ]),
        include_past: z.boolean().default(false),
      })
      .strict(),
    methods: [M.trips, M.tripsByUser],
    async handler(g, i, c) {
      const r = asObject(
        await (i.selector.type === 'user'
          ? g.call(
              M.tripsByUser,
              {
                userId: i.selector.user_id,
                pageSize: i.page_size,
                pageToken: c.token,
                statusesIn: [],
                ascending: true,
                includePast: i.include_past,
              },
              'couchers_list_public_trips',
            )
          : g.call(
              M.trips,
              { communityId: i.selector.community_id, pageSize: i.page_size, pageToken: c.token },
              'couchers_list_public_trips',
            )),
      );
      return {
        data: {
          public_trips: list(r, 'publicTrips').map((x) =>
            fields(x, [
              'tripId',
              'userId',
              'title',
              'city',
              'fromDate',
              'toDate',
              'created',
              'description',
            ]),
          ),
        },
        next: typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined,
        text: true,
      };
    },
  }),
  defineTool({
    name: 'couchers_list_communities',
    title: 'List communities',
    description: 'List communities for the signed-in member or search by a bounded text query.',
    toolset: 'events',
    input: z
      .object({
        ...listSchemas,
        selector: z.discriminatedUnion('type', [
          z.object({ type: z.literal('mine') }).strict(),
          z.object({ type: z.literal('search'), query: z.string().min(1).max(120) }).strict(),
        ]),
      })
      .strict(),
    methods: [M.communitiesMine, M.communitiesSearch],
    async handler(g, i, c) {
      const r = asObject(
        await (i.selector.type === 'search'
          ? g.call(
              M.communitiesSearch,
              { query: i.selector.query, pageSize: i.page_size },
              'couchers_list_communities',
            )
          : g.call(
              M.communitiesMine,
              { userId: 0, pageSize: i.page_size, pageToken: c.token },
              'couchers_list_communities',
            )),
      );
      return {
        data: {
          communities: list(r, 'communities').map((x) =>
            fields(x, ['communityId', 'name', 'slug', 'member', 'memberCount', 'created']),
          ),
        },
        next:
          i.selector.type === 'mine' && typeof r.nextPageToken === 'string'
            ? r.nextPageToken
            : undefined,
      };
    },
  }),
]);

export interface Access {
  toolsets: readonly Toolset[];
  enableMessages: boolean;
}
export function selectTools(config: Access): ToolDefinition[] {
  return ALL_TOOLS.filter(
    (tool) =>
      config.toolsets.includes(tool.toolset) && (!tool.requiresMessages || config.enableMessages),
  );
}
export async function executeTool(
  tool: ToolDefinition,
  gateway: ToolGateway,
  raw: unknown,
): Promise<Record<string, unknown>> {
  const requestId = randomUUID();
  const parsed = tool.input.safeParse(raw ?? {});
  if (!parsed.success)
    return {
      error: {
        category: 'validation_error',
        message: parsed.error.issues
          .slice(0, 4)
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; '),
        retryable: false,
        request_id: requestId,
      },
    };
  const input = parsed.data;
  const { cursor, ...filter } = input;
  let decoded: { token: string; depth: number };
  try {
    decoded = decodeCursor(typeof cursor === 'string' ? cursor : undefined, tool.name, filter);
  } catch {
    return {
      error: {
        category: 'validation_error',
        message: 'Invalid, expired, or filter-mismatched cursor.',
        retryable: false,
        request_id: requestId,
      },
    };
  }
  try {
    const tracedGateway: ToolGateway = {
      call: (method, request, name, signal) =>
        gateway.call(method, request, name, signal, requestId),
    };
    const output = await tool.handler(tracedGateway, input, decoded);
    const hasMore = Boolean(output.next);
    const maxPages =
      tool.name === 'couchers_search_users' || tool.name === 'couchers_list_references'
        ? 10
        : Number.POSITIVE_INFINITY;
    const boundedPage = {
      has_more: hasMore && decoded.depth + 1 < maxPages,
      next_cursor:
        hasMore && decoded.depth + 1 < maxPages
          ? encodeCursor(tool.name, filter, output.next ?? '', decoded.depth + 1)
          : null,
      ...(output.total === undefined ? {} : { total_items: output.total }),
      ...(hasMore && decoded.depth + 1 >= maxPages ? { limit_reached: true } : {}),
    };
    const envelope = untrustedEnvelope(output.data, Boolean(output.text));
    const result = { ...envelope, ...(output.next === undefined ? {} : { page: boundedPage }) };
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 100 * 1024)
      return {
        error: {
          category: 'failed_precondition',
          message: 'The result exceeded the connector response budget.',
          retryable: false,
          request_id: requestId,
        },
      };
    return result;
  } catch (error) {
    const mapped = publicError(error);
    return { error: { ...mapped, request_id: requestId } };
  }
}
