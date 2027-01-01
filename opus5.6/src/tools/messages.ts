import * as z from 'zod/v4';
import type { GetGroupChatMessagesRes, SearchMessagesRes } from '../gen/conversations.js';
import type { GetHostRequestMessagesRes } from '../gen/requests.js';
import { pageFromToken } from '../security/envelope.js';
import { idSchema, pageSizeSchema, pageTokenSchema, type ToolSpec } from './define-tool.js';
import { viewMessage } from './views/message.js';

const messageItem = z.strictObject({
  message_id: z.string(),
  author_user_id: z.string(),
  time: z.string().optional(),
  kind: z.string(),
  text: z.string().optional(),
});

const hostMessagesInput = z.strictObject({
  host_request_id: idSchema,
  page_size: pageSizeSchema(20, 50),
  page_token: pageTokenSchema,
});

export const getHostRequestMessagesTool: ToolSpec<typeof hostMessagesInput, z.ZodObject> = {
  name: 'couchers_get_host_request_messages',
  title: 'Get host request messages',
  description:
    'Use this when you need the messages on one host request. This tool is available only when message text is enabled.',
  toolset: 'inbox',
  needsMessages: true,
  rpcs: ['/org.couchers.api.requests.Requests/GetHostRequestMessages'],
  input: hostMessagesInput,
  output: z.strictObject({ messages: z.array(messageItem) }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, unknown>, GetHostRequestMessagesRes>(
      '/org.couchers.api.requests.Requests/GetHostRequestMessages',
      {
        hostRequestId: input.host_request_id,
        lastMessageId: input.page_token === '' ? '0' : input.page_token,
        number: input.page_size,
      },
      'couchers_get_host_request_messages',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        messages: response.messages.map((message, index) =>
          viewMessage(message, true, `data.messages.${index}`, truncated),
        ),
      },
      page: pageFromToken(response.noMore ? '' : response.lastMessageId, response.noMore),
      truncated_fields: truncated,
    };
  },
};

const chatInput = z.strictObject({
  group_chat_id: idSchema,
  unseen_only: z.boolean().default(false),
  page_size: pageSizeSchema(20, 50),
  page_token: pageTokenSchema,
});

export const getChatMessagesTool: ToolSpec<typeof chatInput, z.ZodObject> = {
  name: 'couchers_get_chat_messages',
  title: 'Get chat messages',
  description:
    'Use this when you need messages from one group chat or direct message. This tool is available only when message text is enabled.',
  toolset: 'inbox',
  needsMessages: true,
  rpcs: ['/org.couchers.api.conversations.Conversations/GetGroupChatMessages'],
  input: chatInput,
  output: z.strictObject({ messages: z.array(messageItem) }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, unknown>, GetGroupChatMessagesRes>(
      '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
      {
        groupChatId: input.group_chat_id,
        lastMessageId: input.page_token === '' ? '0' : input.page_token,
        number: input.page_size,
        onlyUnseen: input.unseen_only,
      },
      'couchers_get_chat_messages',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        messages: response.messages.map((message, index) =>
          viewMessage(message, true, `data.messages.${index}`, truncated),
        ),
      },
      page: pageFromToken(response.noMore ? '' : response.lastMessageId, response.noMore),
      truncated_fields: truncated,
    };
  },
};

const searchInput = z.strictObject({
  query: z.string().min(2),
  page_size: pageSizeSchema(20, 50),
  page_token: pageTokenSchema,
});

export const searchMessagesTool: ToolSpec<typeof searchInput, z.ZodObject> = {
  name: 'couchers_search_messages',
  title: 'Search messages',
  description:
    'Use this when you need to search chats and direct messages. It does not search host-request threads. Available only when message text is enabled.',
  toolset: 'inbox',
  needsMessages: true,
  rpcs: ['/org.couchers.api.conversations.Conversations/SearchMessages'],
  input: searchInput,
  output: z.strictObject({
    results: z.array(
      z.strictObject({
        group_chat_id: z.string(),
        message: messageItem.optional(),
      }),
    ),
  }),
  run: async (input, ctx) => {
    const response = await ctx.gateway.call<Record<string, unknown>, SearchMessagesRes>(
      '/org.couchers.api.conversations.Conversations/SearchMessages',
      {
        query: input.query,
        lastMessageId: input.page_token === '' ? '0' : input.page_token,
        number: input.page_size,
      },
      'couchers_search_messages',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        results: response.results.map((item, index) => ({
          group_chat_id: item.groupChatId,
          ...(item.message === undefined
            ? {}
            : {
                message: viewMessage(
                  item.message,
                  true,
                  `data.results.${index}.message`,
                  truncated,
                ),
              }),
        })),
      },
      page: pageFromToken(response.noMore ? '' : response.lastMessageId, response.noMore),
      truncated_fields: truncated,
    };
  },
};

export const messageTools = [getHostRequestMessagesTool, getChatMessagesTool, searchMessagesTool];
