import { z } from 'zod';
import { defineTool } from './define-tool.js';
import { optId } from './projections/common.js';
import {
  messageSchema,
  notificationSchema,
  projectMessage,
  projectNotification,
  projectThreads,
  threadCategory,
  threadSchema,
} from './projections/inbox.js';
import { enumList, flag, pagination, query, str, uid64 } from './schemas.js';

const THREADS = '/org.couchers.api.conversations.Conversations/ListMessageThreads';
const CHAT_MESSAGES = '/org.couchers.api.conversations.Conversations/GetGroupChatMessages';
const SEARCH_MESSAGES = '/org.couchers.api.conversations.Conversations/SearchMessages';
const NOTIFICATIONS = '/org.couchers.notifications.Notifications/ListNotifications';

const listMessageThreads = defineTool({
  name: 'couchers_list_message_threads',
  title: 'List inbox threads',
  description:
    'List inbox threads (direct messages, group chats and host requests), most recent first. Message previews appear only when message access is enabled.',
  toolset: 'inbox',
  methods: [THREADS],
  paged: true,
  input: z.strictObject({
    categories: enumList(threadCategory, 'Thread categories to include; empty means all'),
    archived: z.boolean().optional().describe('true for archived only, false for unarchived only'),
    only_unread: flag('Only threads with unread messages'),
    ...pagination(),
  }),
  output: z.strictObject({ threads: z.array(threadSchema) }),
  async handler(input, { rpc, text, pager, messagesEnabled }) {
    const r = await rpc.call(THREADS, {
      categories: input.categories.map((c) => threadCategory.toProto(c)),
      onlyArchived: input.archived,
      onlyUnread: input.only_unread,
      pageSize: input.page_size,
      pageToken: pager.token,
    });
    const threads = projectThreads(
      text.cap(r.threads, input.page_size, 'threads'),
      text,
      messagesEnabled,
    );
    return { data: { threads }, page: pager.next(r.nextPageToken), count: threads.length };
  },
});

const listNotifications = defineTool({
  name: 'couchers_list_notifications',
  title: 'List notifications',
  description:
    'List in-app notifications, newest first. Private message text and account security details are withheld.',
  toolset: 'inbox',
  methods: [NOTIFICATIONS],
  paged: true,
  input: z.strictObject({
    only_unread: flag('Only unread notifications'),
    ...pagination(),
  }),
  output: z.strictObject({ notifications: z.array(notificationSchema) }),
  async handler(input, { rpc, text, pager, messagesEnabled }) {
    const r = await rpc.call(NOTIFICATIONS, {
      onlyUnread: input.only_unread,
      pageSize: input.page_size,
      pageToken: pager.token,
    });
    const notifications = text
      .cap(r.notifications, input.page_size, 'notifications')
      .map((n, i) => projectNotification(n, text, `notifications[${i}]`, messagesEnabled));
    return {
      data: { notifications },
      page: pager.next(r.nextPageToken),
      count: notifications.length,
    };
  },
});

const getChatMessages = defineTool({
  name: 'couchers_get_chat_messages',
  title: 'Read chat messages',
  description:
    'Read private messages in a direct or group chat, newest first. Does not mark them as read.',
  toolset: 'inbox',
  methods: [CHAT_MESSAGES],
  requiresMessages: true,
  paged: true,
  input: z.strictObject({
    group_chat_id: uid64('Chat ID from couchers_list_message_threads'),
    only_unseen: flag('Only unread messages'),
    ...pagination(),
  }),
  output: z.strictObject({ messages: z.array(messageSchema) }),
  async handler(input, { rpc, text, pager }) {
    const r = await rpc.call(CHAT_MESSAGES, {
      groupChatId: input.group_chat_id,
      lastMessageId: pager.token || '0',
      number: input.page_size,
      onlyUnseen: input.only_unseen,
    });
    const messages = text
      .cap(r.messages, input.page_size, 'messages')
      .map((m, i) => projectMessage(m, text, `messages[${i}]`));
    return {
      data: { messages },
      page: pager.next(optId(r.lastMessageId), { hasMore: !r.noMore }),
      count: messages.length,
    };
  },
});

const searchMessages = defineTool({
  name: 'couchers_search_messages',
  title: 'Search chat messages',
  description:
    'Search the text of private messages in direct and group chats. Host request messages are not searched.',
  toolset: 'inbox',
  methods: [SEARCH_MESSAGES],
  requiresMessages: true,
  paged: true,
  input: z.strictObject({ query: query('Text to find', 2), ...pagination() }),
  output: z.strictObject({
    results: z.array(z.strictObject({ group_chat_id: str, message: messageSchema })),
  }),
  async handler(input, { rpc, text, pager }) {
    const r = await rpc.call(SEARCH_MESSAGES, {
      query: input.query,
      lastMessageId: pager.token || '0',
      number: input.page_size,
    });
    const results = text.cap(r.results, input.page_size, 'results').flatMap((res, i) =>
      res.message
        ? [
            {
              group_chat_id: res.groupChatId,
              message: projectMessage(res.message, text, `results[${i}]`),
            },
          ]
        : [],
    );
    return {
      data: { results },
      page: pager.next(optId(r.lastMessageId), { hasMore: !r.noMore }),
      count: results.length,
    };
  },
});

export const conversationTools = [
  listMessageThreads,
  listNotifications,
  getChatMessages,
  searchMessages,
];
