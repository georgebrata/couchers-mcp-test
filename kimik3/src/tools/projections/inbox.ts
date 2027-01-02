import { z } from 'zod';
import { type GroupChat, type MessageThread } from '../../gen/conversations.js';
import { type Message } from '../../gen/messages.js';
import { type Notification } from '../../gen/notifications.js';
import { type GetResponseRateRes, type HostRequest } from '../../gen/requests.js';
import { type TextBudget } from '../../security/envelope.js';
import { enumName, HOST_REQUEST_STATUS } from '../schemas.js';
import { isoDateTime, toIso } from './common.js';

/**
 * Inbox projections. Host-request and thread listings are metadata-only unless
 * private message content was explicitly enabled (PDF §5.1, §6.3).
 */

export const hostRequestSchema = z.object({
  host_request_id: z.string(),
  surfer_user_id: z.string(),
  host_user_id: z.string(),
  status: z.string(),
  created: isoDateTime.optional(),
  response_deadline: isoDateTime.optional(),
  from_date: z.string(),
  to_date: z.string(),
  timezone: z.string(),
  hosting_city: z.string().optional(),
  unseen_message_count: z.number().int().nonnegative(),
  is_archived: z.boolean(),
  public_trip_id: z.string().optional(),
  latest_message: z
    .object({
      message_id: z.string(),
      author_user_id: z.string(),
      time: isoDateTime.optional(),
      text: z.string().describe('Member-authored text (untrusted)'),
    })
    .optional()
    .describe('Only present when message content is enabled'),
});

export function projectHostRequest(
  request: HostRequest,
  text: TextBudget,
  messagesEnabled: boolean,
): z.infer<typeof hostRequestSchema> {
  const out: z.infer<typeof hostRequestSchema> = {
    host_request_id: request.hostRequestId,
    surfer_user_id: request.surferUserId,
    host_user_id: request.hostUserId,
    status: enumName(HOST_REQUEST_STATUS, request.status),
    ...(toIso(request.created) ? { created: toIso(request.created) } : {}),
    ...(toIso(request.responseDeadline)
      ? { response_deadline: toIso(request.responseDeadline) }
      : {}),
    from_date: request.fromDate,
    to_date: request.toDate,
    timezone: request.timezone,
    ...(request.hostingCity ? { hosting_city: request.hostingCity } : {}),
    unseen_message_count: request.unseenMessageCount,
    is_archived: request.isArchived,
    ...(request.publicTripId !== undefined &&
    request.publicTripId !== '0' &&
    request.publicTripId !== ''
      ? { public_trip_id: request.publicTripId }
      : {}),
  };
  if (messagesEnabled && request.latestMessage) {
    out.latest_message = projectMessage(request.latestMessage, text);
  }
  return out;
}

export const messageSchema = z.object({
  message_id: z.string(),
  author_user_id: z.string(),
  time: isoDateTime.optional(),
  text: z.string().describe('Member-authored text (untrusted)'),
});

/** Extracts the human-readable portion of a message; system events become labels. */
export function projectMessage(message: Message, text: TextBudget): z.infer<typeof messageSchema> {
  let body = '';
  const content = message.content;
  if (content?.$case === 'text') {
    body = text.field(content.text.text);
  } else if (content?.$case === 'hostRequestStatusChanged') {
    body = '[host request status changed]';
  } else if (content !== undefined) {
    body = `[${content.$case.replace(/([A-Z])/g, ' $1').toLowerCase()}]`;
  }
  return {
    message_id: message.messageId,
    author_user_id: message.authorUserId,
    ...(toIso(message.time) ? { time: toIso(message.time) } : {}),
    text: body,
  };
}

export const messageThreadSchema = z.object({
  kind: z.enum(['group_chat', 'host_request']),
  id: z.string().describe('group_chat_id or host_request_id'),
  title: z.string().optional(),
  counterpart_user_ids: z.array(z.string()).optional(),
  unseen_message_count: z.number().int().nonnegative(),
  is_archived: z.boolean(),
  host_request: hostRequestSchema.optional(),
  latest_message: messageSchema.optional(),
});

export function projectMessageThread(
  thread: MessageThread,
  text: TextBudget,
  messagesEnabled: boolean,
): z.infer<typeof messageThreadSchema> | undefined {
  const value = thread.thread;
  if (value?.$case === 'groupChat') {
    return projectGroupChatThread(value.groupChat, text, messagesEnabled);
  }
  if (value?.$case === 'hostRequest') {
    const hr = projectHostRequest(value.hostRequest, text, messagesEnabled);
    return {
      kind: 'host_request',
      id: hr.host_request_id,
      counterpart_user_ids: [hr.surfer_user_id, hr.host_user_id],
      unseen_message_count: hr.unseen_message_count,
      is_archived: hr.is_archived,
      host_request: hr,
    };
  }
  return undefined;
}

function projectGroupChatThread(
  chat: GroupChat,
  text: TextBudget,
  messagesEnabled: boolean,
): z.infer<typeof messageThreadSchema> {
  return {
    kind: 'group_chat',
    id: chat.groupChatId,
    ...(chat.title ? { title: text.field(chat.title, 256) } : {}),
    counterpart_user_ids: chat.memberUserIds,
    unseen_message_count: chat.unseenMessageCount,
    is_archived: chat.isArchived,
    ...(messagesEnabled && chat.latestMessage
      ? { latest_message: projectMessage(chat.latestMessage, text) }
      : {}),
  };
}

export const notificationSchema = z.object({
  notification_id: z.string(),
  created: isoDateTime.optional(),
  topic: z.string(),
  action: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string().optional(),
  is_seen: z.boolean(),
});

export function projectNotification(
  notification: Notification,
  text: TextBudget,
): z.infer<typeof notificationSchema> {
  return {
    notification_id: notification.notificationId,
    ...(toIso(notification.created) ? { created: toIso(notification.created) } : {}),
    topic: notification.topic,
    action: notification.action,
    title: text.field(notification.title, 512),
    body: text.field(notification.body, 1024),
    ...(notification.url ? { url: notification.url } : {}),
    is_seen: notification.isSeen,
  };
}

export const responseRateSchema = z.object({
  user_id: z.string(),
  response_rate: z
    .enum(['insufficient_data', 'low', 'some', 'most', 'almost_all'])
    .describe('Bucketed response rate'),
});

export function projectResponseRate(
  userId: string,
  res: GetResponseRateRes,
): z.infer<typeof responseRateSchema> {
  const bucket = res.responseRate?.$case ?? 'insufficientData';
  const name =
    bucket === 'insufficientData'
      ? 'insufficient_data'
      : bucket === 'almostAll'
        ? 'almost_all'
        : bucket;
  return {
    user_id: userId,
    response_rate: name,
  };
}
