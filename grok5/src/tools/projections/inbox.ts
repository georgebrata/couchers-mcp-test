import { z } from 'zod';
import {
  MessageThreadCategory,
  type GroupChat,
  type MessageThread,
} from '../../gen/conversations.js';
import { HostRequestStatus, type Message } from '../../gen/messages.js';
import type { Notification } from '../../gen/notifications.js';
import { HostRequestSortBy, StayRole, type HostRequest } from '../../gen/requests.js';
import type { TextBudget } from '../../security/envelope.js';
import { MAX_FIELD_BYTES } from '../../security/sanitize.js';
import { bool, enumMap, int, optStr, str } from '../schemas.js';
import { iso, LIST_TEXT_BYTES, optDate, optId, SNIPPET_BYTES } from './common.js';

export const requestStatus = enumMap({
  pending: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
  accepted: HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED,
  declined: HostRequestStatus.HOST_REQUEST_STATUS_DECLINED,
  confirmed: HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED,
  cancelled: HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED,
});
export const stayRole = enumMap({
  hosting: StayRole.STAY_ROLE_HOSTING,
  surfing: StayRole.STAY_ROLE_SURFING,
});
export const requestSort = enumMap({
  last_active: HostRequestSortBy.HOST_REQUEST_SORT_BY_LAST_ACTIVE,
  from_date: HostRequestSortBy.HOST_REQUEST_SORT_BY_FROM_DATE,
});
export const threadCategory = enumMap({
  chats: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_CHATS,
  hosting: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_HOSTING,
  surfing: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_SURFING,
  my_public_trips: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_MY_PUBLIC_TRIPS,
});

export const messageSchema = z.strictObject({
  message_id: str,
  author_user_id: str,
  time: optStr,
  kind: z.enum([
    'text',
    'chat_created',
    'chat_edited',
    'user_invited',
    'user_left',
    'user_made_admin',
    'user_removed_admin',
    'user_removed',
    'status_changed',
    'unknown',
  ]),
  text: optStr,
  target_user_id: optStr,
  status: requestStatus.output.optional(),
});
type MessageOut = z.input<typeof messageSchema>;

export function projectMessage(
  m: Message,
  t: TextBudget,
  p: string,
  maxBytes = MAX_FIELD_BYTES,
): MessageOut {
  const base = { message_id: m.messageId, author_user_id: m.authorUserId, time: iso(m.time) };
  const c = m.content;
  switch (c?.$case) {
    case 'text':
      return { ...base, kind: 'text', text: t.text(c.text.text, `${p}.text`, maxBytes) };
    case 'chatCreated':
      return { ...base, kind: 'chat_created' };
    case 'chatEdited':
      return { ...base, kind: 'chat_edited' };
    case 'userLeft':
      return { ...base, kind: 'user_left' };
    case 'userInvited':
      return { ...base, kind: 'user_invited', target_user_id: c.userInvited.targetUserId };
    case 'userMadeAdmin':
      return { ...base, kind: 'user_made_admin', target_user_id: c.userMadeAdmin.targetUserId };
    case 'userRemovedAdmin':
      return {
        ...base,
        kind: 'user_removed_admin',
        target_user_id: c.userRemovedAdmin.targetUserId,
      };
    case 'groupChatUserRemoved':
      return {
        ...base,
        kind: 'user_removed',
        target_user_id: c.groupChatUserRemoved.targetUserId,
      };
    case 'hostRequestStatusChanged':
      return {
        ...base,
        kind: 'status_changed',
        status: requestStatus.toName(c.hostRequestStatusChanged.status),
      };
    default:
      return { ...base, kind: 'unknown' };
  }
}

const latest = {
  last_message_at: optStr,
  latest_message: messageSchema.optional().describe('Present only when messages are enabled'),
};

function projectLatest(m: Message | undefined, t: TextBudget, p: string, messages: boolean) {
  return {
    last_message_at: iso(m?.time),
    latest_message:
      messages && m ? projectMessage(m, t, `${p}.latest_message`, SNIPPET_BYTES) : undefined,
  };
}

export const hostRequestSchema = z.strictObject({
  host_request_id: str,
  host_user_id: str,
  surfer_user_id: str,
  status: requestStatus.output,
  from_date: optStr,
  to_date: optStr,
  timezone: optStr,
  city: optStr,
  created: optStr,
  response_deadline: optStr,
  archived: bool,
  unseen_messages: int,
  public_trip_id: optStr,
  ...latest,
});

export function projectHostRequest(
  r: HostRequest,
  t: TextBudget,
  p: string,
  messages: boolean,
): z.input<typeof hostRequestSchema> {
  return {
    host_request_id: r.hostRequestId,
    host_user_id: r.hostUserId,
    surfer_user_id: r.surferUserId,
    status: requestStatus.toName(r.status),
    from_date: optDate(r.fromDate),
    to_date: optDate(r.toDate),
    timezone: t.optionalLine(r.timezone, `${p}.timezone`, 64),
    city: t.optionalLine(r.hostingCity, `${p}.city`),
    created: iso(r.created),
    response_deadline: iso(r.responseDeadline),
    archived: r.isArchived,
    unseen_messages: r.unseenMessageCount,
    public_trip_id: optId(r.publicTripId),
    ...projectLatest(r.latestMessage, t, p, messages),
  };
}

const chatSchema = z.strictObject({
  group_chat_id: str,
  title: optStr,
  is_direct: bool,
  member_count: int,
  member_user_ids: z.array(str),
  created: optStr,
  archived: bool,
  muted: bool,
  unseen_messages: int,
  ...latest,
});

function projectChat(
  c: GroupChat,
  t: TextBudget,
  p: string,
  messages: boolean,
): z.input<typeof chatSchema> {
  return {
    group_chat_id: c.groupChatId,
    title: t.optionalLine(c.title, `${p}.title`),
    is_direct: c.isDm,
    member_count: c.memberUserIds.length,
    member_user_ids: t.cap(c.memberUserIds, 20, `${p}.member_user_ids`),
    created: iso(c.created),
    archived: c.isArchived,
    muted: c.muteInfo?.muted ?? false,
    unseen_messages: c.unseenMessageCount,
    ...projectLatest(c.latestMessage, t, p, messages),
  };
}

export const threadSchema = z.strictObject({
  kind: z.enum(['chat', 'host_request']),
  chat: chatSchema.optional(),
  host_request: hostRequestSchema.optional(),
});

export function projectThreads(
  threads: readonly MessageThread[],
  t: TextBudget,
  messages: boolean,
): z.input<typeof threadSchema>[] {
  return threads.flatMap(({ thread }, i): z.input<typeof threadSchema>[] => {
    const p = `threads[${i}]`;
    if (thread?.$case === 'groupChat') {
      return [{ kind: 'chat', chat: projectChat(thread.groupChat, t, p, messages) }];
    }
    if (thread?.$case === 'hostRequest') {
      return [
        {
          kind: 'host_request',
          host_request: projectHostRequest(thread.hostRequest, t, p, messages),
        },
      ];
    }
    return [];
  });
}

const topics = (topic: string, actions: string[]) => actions.map((a) => `${topic}/${a}`);

/** Notification kinds whose rendered text holds no private messages or account secrets. */
const OPEN_NOTIFICATIONS: ReadonlySet<string> = new Set([
  ...topics('badge', ['add', 'remove']),
  ...topics('chat', ['missed_messages']),
  ...topics('discussion', ['create', 'comment']),
  ...topics('event', [
    'cancel',
    'comment',
    'create_any',
    'create_approved',
    'delete',
    'invite_organizer',
    'reminder',
    'update',
  ]),
  ...topics('friend_request', ['accept', 'create']),
  ...topics('general', ['new_blog_post', 'year_recap']),
  ...topics('host_request', [
    'accept',
    'cancel',
    'confirm',
    'create',
    'missed_messages',
    'reject',
    'reminder',
  ]),
  ...topics('onboarding', ['reminder']),
  ...topics('reference', [
    'receive_friend',
    'receive_hosted',
    'receive_surfed',
    'reminder_hosted',
    'reminder_surfed',
  ]),
  ...topics('thread', ['reply']),
]);

/** Notification kinds whose body is the text of a private message. */
const MESSAGE_NOTIFICATIONS: ReadonlySet<string> = new Set([
  'chat/message',
  'host_request/message',
]);

export function safeCouchersUrl(raw: string): string | undefined {
  const url = URL.parse(raw);
  if (url?.origin !== 'https://couchers.org' || url.username || url.password) {
    return undefined;
  }
  if (url.search || url.href.includes('?') || url.pathname.length > 300) return undefined;
  return `${url.origin}${url.pathname}`;
}

export const notificationSchema = z.strictObject({
  notification_id: str,
  created: optStr,
  topic: str,
  action: str,
  seen: bool,
  title: optStr,
  body: optStr,
  url: optStr,
  content_withheld: z
    .enum(['messages_disabled', 'restricted_topic'])
    .optional()
    .describe('Why some content of this notification is omitted'),
});

export function projectNotification(
  n: Notification,
  t: TextBudget,
  p: string,
  messages: boolean,
): z.input<typeof notificationSchema> {
  const kind = `${n.topic}/${n.action}`;
  const base = {
    notification_id: n.notificationId,
    created: iso(n.created),
    topic: t.line(n.topic, `${p}.topic`, 64),
    action: t.line(n.action, `${p}.action`, 64),
    seen: n.isSeen,
  };
  const isMessage = MESSAGE_NOTIFICATIONS.has(kind);
  if (!isMessage && !OPEN_NOTIFICATIONS.has(kind)) {
    return { ...base, content_withheld: 'restricted_topic' };
  }
  const shared = {
    ...base,
    title: t.optionalLine(n.title, `${p}.title`),
    url: safeCouchersUrl(n.url),
  };
  if (isMessage && !messages) return { ...shared, content_withheld: 'messages_disabled' };
  return { ...shared, body: t.optionalText(n.body, `${p}.body`, LIST_TEXT_BYTES) };
}
