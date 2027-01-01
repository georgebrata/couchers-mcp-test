import * as z from 'zod/v4';
import type { ListMessageThreadsRes } from '../gen/conversations.js';
import type { ListNotificationsRes } from '../gen/notifications.js';
import type {
  GetResponseRateRes,
  HostRequest,
  ListHostRequestsRes,
  ListStaysRes,
} from '../gen/requests.js';
import { pageFromToken } from '../security/envelope.js';
import { cleanOptional } from '../security/sanitize.js';
import { idSchema, pageSizeSchema, pageTokenSchema, type ToolSpec } from './define-tool.js';
import { viewHostRequest } from './views/host-request.js';
import { notificationTextAllowed, viewMessage } from './views/message.js';

const hostRequestItem = z.strictObject({
  host_request_id: z.string(),
  surfer_user_id: z.string(),
  host_user_id: z.string(),
  status: z.string(),
  created: z.string().optional(),
  from_date: z.string(),
  to_date: z.string(),
  timezone: z.string(),
  hosting_city: z.string(),
  unseen_message_count: z.number(),
  public_trip_id: z.string().optional(),
  is_archived: z.boolean().optional(),
  response_deadline: z.string().optional(),
  latest_message: z
    .strictObject({
      message_id: z.string(),
      author_user_id: z.string(),
      time: z.string().optional(),
      kind: z.string(),
      text: z.string().optional(),
    })
    .optional(),
});

const listHostRequestsInput = z
  .strictObject({
    role: z.enum(['any', 'hosting', 'surfing']).default('any'),
    active_only: z.boolean().default(false),
    archived: z.boolean().optional(),
    status: z.array(z.string()).default([]),
    sort_by: z.enum(['last_active', 'from_date']).default('last_active'),
    page_size: pageSizeSchema(20, 50),
    page_token: pageTokenSchema,
  })
  .refine((value) => value.archived === undefined || value.role === 'any', {
    message: 'archived can be used only when role is any',
  });

export const listHostRequestsTool: ToolSpec<z.ZodObject, z.ZodObject> = {
  name: 'couchers_list_host_requests',
  title: 'List host requests',
  description:
    'Use this when you need the signed-in member’s host requests. archived works only with role any. Message text is omitted unless messages are enabled.',
  toolset: 'inbox',
  rpcs: ['/org.couchers.api.requests.Requests/ListHostRequests'],
  input: listHostRequestsInput,
  output: z.strictObject({ host_requests: z.array(hostRequestItem) }),
  run: async (input, ctx) => {
    const parsed = listHostRequestsInput.parse(input);
    const response = await ctx.gateway.call<Record<string, unknown>, ListHostRequestsRes>(
      '/org.couchers.api.requests.Requests/ListHostRequests',
      {
        number: parsed.page_size,
        onlyActive: parsed.active_only,
        onlySent: parsed.role === 'surfing',
        onlyReceived: parsed.role === 'hosting',
        onlyArchived: parsed.archived,
        statusIn: parsed.status,
        sortBy:
          parsed.sort_by === 'from_date'
            ? 'HOST_REQUEST_SORT_BY_FROM_DATE'
            : 'HOST_REQUEST_SORT_BY_LAST_ACTIVE',
        pageToken: parsed.page_token,
      },
      'couchers_list_host_requests',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        host_requests: response.hostRequests.map((item, index) =>
          viewHostRequest(item, ctx.enableMessages, `data.host_requests.${index}`, truncated, true),
        ),
      },
      page: pageFromToken(response.nextPageToken, response.noMore),
      truncated_fields: truncated,
    };
  },
};

const getHostRequestInput = z.strictObject({ host_request_id: idSchema });

export const getHostRequestTool: ToolSpec<typeof getHostRequestInput, z.ZodObject> = {
  name: 'couchers_get_host_request',
  title: 'Get host request',
  description:
    'Use this when you need one host request. Coordinates are omitted. Message text is omitted unless messages are enabled.',
  toolset: 'inbox',
  rpcs: ['/org.couchers.api.requests.Requests/GetHostRequest'],
  input: getHostRequestInput,
  output: hostRequestItem,
  run: async (input, ctx) => {
    const request = await ctx.gateway.call<{ hostRequestId: string }, HostRequest>(
      '/org.couchers.api.requests.Requests/GetHostRequest',
      { hostRequestId: input.host_request_id },
      'couchers_get_host_request',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: viewHostRequest(request, ctx.enableMessages, 'data', truncated, false),
      truncated_fields: truncated,
    };
  },
};

const staysInput = z.strictObject({
  role: z.enum(['hosting', 'surfing']),
  page_size: pageSizeSchema(20, 50),
  page_token: pageTokenSchema,
});

export const listStaysTool: ToolSpec<typeof staysInput, z.ZodObject> = {
  name: 'couchers_list_stays',
  title: 'List stays',
  description:
    'Use this when you need current and upcoming stays for the signed-in member as host or guest. Past stays are not returned.',
  toolset: 'inbox',
  rpcs: ['/org.couchers.api.requests.Requests/ListStays'],
  input: staysInput,
  output: z.strictObject({ stays: z.array(hostRequestItem) }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, unknown>, ListStaysRes>(
      '/org.couchers.api.requests.Requests/ListStays',
      {
        role: input.role === 'hosting' ? 'STAY_ROLE_HOSTING' : 'STAY_ROLE_SURFING',
        pageSize: input.page_size,
        pageToken: input.page_token,
      },
      'couchers_list_stays',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        stays: response.hostRequests.map((item, index) =>
          viewHostRequest(item, ctx.enableMessages, `data.stays.${index}`, truncated, true),
        ),
      },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

const rateInput = z.strictObject({ user_id: idSchema });

export const getResponseRateTool: ToolSpec<typeof rateInput, z.ZodObject> = {
  name: 'couchers_get_response_rate',
  title: 'Get response rate',
  description:
    'Use this when you need a member’s host-request response rate. Times are 33rd and 66th percentiles, not a median.',
  toolset: 'inbox',
  rpcs: ['/org.couchers.api.requests.Requests/GetResponseRate'],
  input: rateInput,
  output: z.strictObject({
    band: z.string(),
    response_time_p33_seconds: z.number().optional(),
    response_time_p66_seconds: z.number().optional(),
  }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<{ userId: string }, GetResponseRateRes>(
      '/org.couchers.api.requests.Requests/GetResponseRate',
      { userId: input.user_id },
      'couchers_get_response_rate',
      ctx.signal,
    );
    const rate = response.responseRate;
    const seconds = (duration: { seconds?: string } | undefined): number | undefined =>
      duration?.seconds === undefined ? undefined : Number(duration.seconds);
    return {
      data: {
        band: rate?.$case ?? 'unknown',
        ...(rate !== undefined &&
        'value' in rate &&
        rate.value !== undefined &&
        'responseTimeP33' in rate.value
          ? { response_time_p33_seconds: seconds(rate.value.responseTimeP33) }
          : {}),
        ...(rate !== undefined &&
        'value' in rate &&
        rate.value !== undefined &&
        'responseTimeP66' in rate.value
          ? { response_time_p66_seconds: seconds(rate.value.responseTimeP66) }
          : {}),
      },
    };
  },
};

const threadsInput = z.strictObject({
  categories: z.array(z.string()).default([]),
  archived: z.boolean().optional(),
  unread_only: z.boolean().default(false),
  page_size: pageSizeSchema(20, 50),
  page_token: pageTokenSchema,
});

export const listMessageThreadsTool: ToolSpec<typeof threadsInput, z.ZodObject> = {
  name: 'couchers_list_message_threads',
  title: 'List message threads',
  description:
    'Use this when you need the signed-in member’s chats and host-request threads. Message text is omitted unless messages are enabled.',
  toolset: 'inbox',
  rpcs: ['/org.couchers.api.conversations.Conversations/ListMessageThreads'],
  input: threadsInput,
  output: z.strictObject({
    threads: z.array(
      z.strictObject({
        kind: z.string(),
        id: z.string(),
        title: z.string().optional(),
        unseen_message_count: z.number().optional(),
        latest_message: z
          .strictObject({
            message_id: z.string(),
            author_user_id: z.string(),
            time: z.string().optional(),
            kind: z.string(),
            text: z.string().optional(),
          })
          .optional(),
      }),
    ),
  }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, unknown>, ListMessageThreadsRes>(
      '/org.couchers.api.conversations.Conversations/ListMessageThreads',
      {
        pageSize: input.page_size,
        pageToken: input.page_token,
        categories: input.categories,
        onlyArchived: input.archived,
        onlyUnread: input.unread_only,
      },
      'couchers_list_message_threads',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        threads: response.threads.map((thread, index) => {
          if (thread.thread?.$case === 'groupChat') {
            const chat = thread.thread.value;
            return {
              kind: 'group_chat',
              id: chat.groupChatId,
              title: cleanOptional(chat.title, 'list', `data.threads.${index}.title`, truncated),
              unseen_message_count: chat.unseenMessageCount,
              ...(chat.latestMessage === undefined
                ? {}
                : {
                    latest_message: viewMessage(
                      chat.latestMessage,
                      ctx.enableMessages,
                      `data.threads.${index}.latest_message`,
                      truncated,
                    ),
                  }),
            };
          }
          if (thread.thread?.$case === 'hostRequest') {
            const request = thread.thread.value;
            return {
              kind: 'host_request',
              id: request.hostRequestId,
              unseen_message_count: request.unseenMessageCount,
              ...(request.latestMessage === undefined
                ? {}
                : {
                    latest_message: viewMessage(
                      request.latestMessage,
                      ctx.enableMessages,
                      `data.threads.${index}.latest_message`,
                      truncated,
                    ),
                  }),
            };
          }
          return { kind: 'unknown', id: '0' };
        }),
      },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

const notificationsInput = z.strictObject({
  unread_only: z.boolean().default(false),
  page_size: pageSizeSchema(20, 50),
  page_token: pageTokenSchema,
});

export const listNotificationsTool: ToolSpec<typeof notificationsInput, z.ZodObject> = {
  name: 'couchers_list_notifications',
  title: 'List notifications',
  description:
    'Use this when you need the signed-in member’s notifications. Message bodies appear only when messages are enabled. Account-security notifications never include body text.',
  toolset: 'inbox',
  rpcs: ['/org.couchers.notifications.Notifications/ListNotifications'],
  input: notificationsInput,
  output: z.strictObject({
    notifications: z.array(
      z.strictObject({
        notification_id: z.string(),
        created: z.string().optional(),
        topic: z.string(),
        action: z.string(),
        title: z.string().optional(),
        body: z.string().optional(),
        is_seen: z.boolean(),
      }),
    ),
  }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, unknown>, ListNotificationsRes>(
      '/org.couchers.notifications.Notifications/ListNotifications',
      {
        onlyUnread: input.unread_only,
        pageSize: input.page_size,
        pageToken: input.page_token,
      },
      'couchers_list_notifications',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        notifications: response.notifications.map((item, index) => ({
          notification_id: item.notificationId,
          ...(item.created === undefined ? {} : { created: item.created }),
          topic: item.topic,
          action: item.action,
          title: cleanOptional(item.title, 'list', `data.notifications.${index}.title`, truncated),
          ...(notificationTextAllowed(item.topic, ctx.enableMessages)
            ? {
                body: cleanOptional(
                  item.body,
                  'record',
                  `data.notifications.${index}.body`,
                  truncated,
                ),
              }
            : {}),
          is_seen: item.isSeen,
        })),
      },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

export const inboxTools = [
  listHostRequestsTool,
  getHostRequestTool,
  listStaysTool,
  getResponseRateTool,
  listMessageThreadsTool,
  listNotificationsTool,
];
