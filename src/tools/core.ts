import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { HostingStatus } from '../gen/api.js';
import { clampPageSize, parseDecimalId } from '../ids.js';
import { getRuntime } from '../runtime.js';
import {
  projectLiteUser,
  projectPing,
  projectSearchUser,
  projectUser,
} from '../security/projection.js';
import { invokeRpc, unaryInvoker } from './invoke.js';
import type { GetLiteUsersReq, GetLiteUsersRes, GetUserReq, ListFriendRequestsRes, ListFriendsRes, PingReq, PingRes, User } from '../gen/api.js';
import type { Empty } from '../gen/google/protobuf/empty.js';
import type { UserSearchReq, UserSearchV2Res } from '../gen/search.js';
import { errorResult, READ_ONLY_ANNOTATIONS, successResult } from './result.js';

const LAST_ACTIVE_NOTE =
  'Authenticated Couchers calls update User.last_active at most once every 5 minutes.';

export function registerCoreTools(server: McpServer): void {
  const runtime = getRuntime();
  const { clients } = runtime.grpc;

  server.registerTool(
    'couchers_ping',
    {
      description: `Return the current member summary and unseen counts. ${LAST_ACTIVE_NOTE}`,
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        const res = await invokeRpc<PingReq, PingRes>({
          toolName: 'couchers_ping',
          method: '/org.couchers.api.core.API/Ping',
          request: {},
          invoker: unaryInvoker(clients.api.ping, clients.api),
        });
        return successResult(projectPing(res), false);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'couchers_get_user',
    {
      description: `Get a minimal member profile. Member-authored text is untrusted. ${LAST_ACTIVE_NOTE}`,
      inputSchema: z.object({
        user: z.string().min(1),
        include_home: z.boolean().default(false),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ user, include_home }) => {
      try {
        const res = await invokeRpc<GetUserReq, User>({
          toolName: 'couchers_get_user',
          method: '/org.couchers.api.core.API/GetUser',
          request: { user },
          invoker: unaryInvoker(clients.api.getUser, clients.api),
        });
        return successResult(projectUser(res, include_home), true);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'couchers_get_lite_users',
    {
      description: `Resolve up to 50 usernames or IDs to lightweight member summaries. ${LAST_ACTIVE_NOTE}`,
      inputSchema: z.object({
        users: z.array(z.string().min(1)).min(1).max(50),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ users }) => {
      try {
        const res = await invokeRpc<GetLiteUsersReq, GetLiteUsersRes>({
          toolName: 'couchers_get_lite_users',
          method: '/org.couchers.api.core.API/GetLiteUsers',
          request: { users },
          invoker: unaryInvoker(clients.api.getLiteUsers, clients.api),
        });
        return successResult(
          {
            responses: res.responses.map((item) => ({
              query: item.query,
              not_found: item.notFound ?? false,
              user: item.user ? projectLiteUser(item.user) : undefined,
            })),
          },
          false,
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'couchers_list_friends',
    {
      description: `List friend user IDs, optionally hydrating up to 50 lite profiles. ${LAST_ACTIVE_NOTE}`,
      inputSchema: z.object({
        hydrate: z.boolean().default(false),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ hydrate }) => {
      try {
        const friends = await invokeRpc<Empty, ListFriendsRes>({
          toolName: 'couchers_list_friends',
          method: '/org.couchers.api.core.API/ListFriends',
          request: {},
          invoker: unaryInvoker(clients.api.listFriends, clients.api),
        });
        if (!hydrate) {
          return successResult({ user_ids: friends.userIds }, false);
        }
        const slice = friends.userIds.slice(0, 50);
        const lite = await invokeRpc<GetLiteUsersReq, GetLiteUsersRes>({
          toolName: 'couchers_list_friends',
          method: '/org.couchers.api.core.API/GetLiteUsers',
          request: { users: slice },
          invoker: unaryInvoker(clients.api.getLiteUsers, clients.api),
        });
        return successResult(
          {
            user_ids: friends.userIds,
            users: lite.responses.map((item) => (item.user ? projectLiteUser(item.user) : { query: item.query, not_found: true })),
          },
          false,
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    'couchers_list_friend_requests',
    {
      description: `List pending sent and received friend requests. ${LAST_ACTIVE_NOTE}`,
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        const res = await invokeRpc<Empty, ListFriendRequestsRes>({
          toolName: 'couchers_list_friend_requests',
          method: '/org.couchers.api.core.API/ListFriendRequests',
          request: {},
          invoker: unaryInvoker(clients.api.listFriendRequests, clients.api),
        });
        return successResult(
          {
            sent: res.sent.map((item) => ({
              friend_request_id: item.friendRequestId,
              user_id: item.userId,
              state: item.state,
              sent: item.sent,
            })),
            received: res.received.map((item) => ({
              friend_request_id: item.friendRequestId,
              user_id: item.userId,
              state: item.state,
              sent: item.sent,
            })),
          },
          false,
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}

export function registerSearchTools(server: McpServer): void {
  const { clients } = getRuntime().grpc;
  server.registerTool(
    'couchers_search_users',
    {
      description: `Search members/hosts with filters. Returns one page only. ${LAST_ACTIVE_NOTE}`,
      inputSchema: z.object({
        query: z.string().optional(),
        query_name_only: z.boolean().default(false),
        search_in_community_id: z.string().optional(),
        hosting_status_filter: z.array(z.nativeEnum(HostingStatus)).optional(),
        guests: z.number().int().positive().optional(),
        only_with_references: z.boolean().default(false),
        only_with_strong_verification: z.boolean().default(false),
        page_size: z.number().int().min(1).max(50).optional(),
        page_token: z.string().optional(),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        const res = await invokeRpc<UserSearchReq, UserSearchV2Res>({
          toolName: 'couchers_search_users',
          method: '/org.couchers.api.search.Search/UserSearchV2',
          deadlineMs: 20_000,
          request: {
            exactlyUserIds: [],
            query: args.query,
            queryNameOnly: args.query_name_only,
            searchInCommunityId: args.search_in_community_id
              ? parseDecimalId(args.search_in_community_id, 'search_in_community_id')
              : undefined,
            hostingStatusFilter: args.hosting_status_filter ?? [],
            smokingLocationFilter: [],
            sleepingArrangementFilter: [],
            parkingDetailsFilter: [],
            meetupStatusFilter: [],
            languageAbilityFilter: [],
            guests: args.guests,
            onlyWithReferences: args.only_with_references,
            onlyWithStrongVerification: args.only_with_strong_verification,
            sameGenderOnly: false,
            pageSize: clampPageSize(args.page_size),
            pageToken: args.page_token ?? '',
          },
          invoker: unaryInvoker(clients.search.userSearchV2, clients.search),
        });
        return successResult(
          {
            results: res.results.map(projectSearchUser),
            next_page_token: res.nextPageToken,
            total_items: res.totalItems,
          },
          true,
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
