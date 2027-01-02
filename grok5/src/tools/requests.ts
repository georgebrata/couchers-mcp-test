import { z } from 'zod';
import { defineTool } from './define-tool.js';
import { optId, responseStats, responseStatsSchema } from './projections/common.js';
import {
  hostRequestSchema,
  messageSchema,
  projectHostRequest,
  projectMessage,
  requestSort,
  requestStatus,
  stayRole,
} from './projections/inbox.js';
import { enumList, flag, id64, pagination, str } from './schemas.js';

const LIST = '/org.couchers.api.requests.Requests/ListHostRequests';
const GET = '/org.couchers.api.requests.Requests/GetHostRequest';
const MESSAGES = '/org.couchers.api.requests.Requests/GetHostRequestMessages';
const STAYS = '/org.couchers.api.requests.Requests/ListStays';
const RATE = '/org.couchers.api.requests.Requests/GetResponseRate';

const listHostRequests = defineTool({
  name: 'couchers_list_host_requests',
  title: 'List host requests',
  description:
    'List host requests of the signed-in member with dates, status and participant IDs. Message previews appear only when message access is enabled.',
  toolset: 'inbox',
  methods: [LIST],
  paged: true,
  input: z
    .strictObject({
      only_active: flag('Only pending, accepted or confirmed requests that have not ended'),
      role: stayRole.input.optional().describe('My role in the stay'),
      archived: z
        .boolean()
        .optional()
        .describe(
          'true for archived only, false for unarchived only. Cannot be combined with role.',
        ),
      status: enumList(requestStatus, 'Statuses to include'),
      sort_by: requestSort.input.default('last_active').describe('Sort order'),
      ...pagination(),
    })
    .refine((v) => v.role === undefined || v.archived === undefined, {
      error: 'role and archived cannot be combined',
      path: ['archived'],
    }),
  output: z.strictObject({ host_requests: z.array(hostRequestSchema) }),
  async handler(input, { rpc, text, pager, messagesEnabled }) {
    const r = await rpc.call(LIST, {
      number: input.page_size,
      onlyActive: input.only_active,
      // Upstream maps these legacy names onto stay roles.
      onlySent: input.role === 'surfing',
      onlyReceived: input.role === 'hosting',
      onlyArchived: input.archived,
      statusIn: input.status.map((s) => requestStatus.toProto(s)),
      sortBy: requestSort.toProto(input.sort_by),
      pageToken: pager.token,
    });
    const items = text
      .cap(r.hostRequests, input.page_size, 'host_requests')
      .map((h, i) => projectHostRequest(h, text, `host_requests[${i}]`, messagesEnabled));
    return {
      data: { host_requests: items },
      page: pager.next(r.nextPageToken, { hasMore: !r.noMore }),
      count: items.length,
    };
  },
});

const getHostRequest = defineTool({
  name: 'couchers_get_host_request',
  title: 'Get host request',
  description: 'Get the dates, status and participants of one host request.',
  toolset: 'inbox',
  methods: [GET],
  input: z.strictObject({ host_request_id: id64('Host request ID') }),
  output: hostRequestSchema,
  async handler(input, { rpc, text, messagesEnabled }) {
    const r = await rpc.call(GET, { hostRequestId: input.host_request_id });
    return { data: projectHostRequest(r, text, 'host_request', messagesEnabled) };
  },
});

const listStays = defineTool({
  name: 'couchers_list_stays',
  title: 'List upcoming stays',
  description:
    'List current and upcoming accepted or confirmed stays, soonest first. For past stays use couchers_list_host_requests.',
  toolset: 'inbox',
  methods: [STAYS],
  paged: true,
  input: z.strictObject({
    role: stayRole.input.describe('hosting when I am the host, surfing when I am the guest'),
    ...pagination(),
  }),
  output: z.strictObject({ stays: z.array(hostRequestSchema) }),
  async handler(input, { rpc, text, pager, messagesEnabled }) {
    const r = await rpc.call(STAYS, {
      role: stayRole.toProto(input.role),
      pageSize: input.page_size,
      pageToken: pager.token,
    });
    const stays = text
      .cap(r.hostRequests, input.page_size, 'stays')
      .map((h, i) => projectHostRequest(h, text, `stays[${i}]`, messagesEnabled));
    return { data: { stays }, page: pager.next(r.nextPageToken), count: stays.length };
  },
});

const getResponseRate = defineTool({
  name: 'couchers_get_response_rate',
  title: 'Get response rate',
  description:
    'Get how often and how quickly a member responds to host requests, as a bucket with 33rd and 66th percentile response times.',
  toolset: 'inbox',
  methods: [RATE],
  input: z.strictObject({ user_id: id64('User ID') }),
  output: responseStatsSchema.extend({ user_id: str }),
  async handler(input, { rpc }) {
    const r = await rpc.call(RATE, { userId: input.user_id });
    return { data: { user_id: input.user_id, ...responseStats(r.responseRate) } };
  },
});

const getHostRequestMessages = defineTool({
  name: 'couchers_get_host_request_messages',
  title: 'Read host request messages',
  description:
    'Read the private messages and status changes of one host request, newest first. Does not mark them as read.',
  toolset: 'inbox',
  methods: [MESSAGES],
  requiresMessages: true,
  paged: true,
  input: z.strictObject({ host_request_id: id64('Host request ID'), ...pagination() }),
  output: z.strictObject({ messages: z.array(messageSchema) }),
  async handler(input, { rpc, text, pager }) {
    const r = await rpc.call(MESSAGES, {
      hostRequestId: input.host_request_id,
      lastMessageId: pager.token || '0',
      number: input.page_size,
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

export const requestTools = [
  listHostRequests,
  getHostRequest,
  listStays,
  getResponseRate,
  getHostRequestMessages,
];
