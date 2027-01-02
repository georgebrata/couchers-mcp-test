import { z } from 'zod';
import { defineTool } from './define-tool.js';
import { notificationSchema, projectNotification } from './projections/inbox.js';
import { cursorParam, pageSize } from './schemas.js';

const LIST_NOTIFICATIONS = '/org.couchers.notifications.Notifications/ListNotifications' as const;

export const listNotificationsTool = defineTool({
  name: 'couchers_list_notifications',
  title: 'List notifications',
  description: 'Lists in-app notifications for the authenticated member.',
  toolset: 'inbox',
  methods: [LIST_NOTIFICATIONS],
  paged: true,
  input: z.object({
    only_unread: z.boolean().default(false),
    page_size: pageSize,
    cursor: cursorParam,
  }),
  output: z.object({
    notifications: z.array(notificationSchema),
  }),
  async handler(input, ctx) {
    const res = await ctx.rpc.call(LIST_NOTIFICATIONS, {
      onlyUnread: input.only_unread,
      pageSize: input.page_size,
      pageToken: ctx.pager.token,
    });
    return {
      data: { notifications: res.notifications.map((n) => projectNotification(n, ctx.text)) },
      page: ctx.pager.next(res.nextPageToken),
    };
  },
});
