import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { clampPageSize, parseUint32Id } from '../ids.js';
import { getRuntime } from '../runtime.js';
import { projectCommunity } from '../security/projection.js';
import { invokeRpc, unaryInvoker } from './invoke.js';
import type {
  ListUserCommunitiesReq,
  ListUserCommunitiesRes,
  SearchCommunitiesReq,
  SearchCommunitiesRes,
} from '../gen/communities.js';
import { errorResult, READ_ONLY_ANNOTATIONS, successResult } from './result.js';

export function registerCommunityTools(server: McpServer): void {
  const { clients } = getRuntime().grpc;
  server.registerTool(
    'couchers_list_communities',
    {
      description:
        'List a member’s communities, or search communities by query. Search mode has no pagination cursor.',
      inputSchema: z.object({
        user_id: z.string().optional(),
        query: z.string().optional(),
        page_size: z.number().int().min(1).max(50).optional(),
        page_token: z.string().optional(),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        if (args.query && args.query.trim() !== '') {
          const res = await invokeRpc<SearchCommunitiesReq, SearchCommunitiesRes>({
            toolName: 'couchers_list_communities',
            method: '/org.couchers.api.communities.Communities/SearchCommunities',
            request: {
              query: args.query,
              pageSize: clampPageSize(args.page_size),
            },
            invoker: unaryInvoker(clients.communities.searchCommunities, clients.communities),
          });
          return successResult(
            {
              communities: res.communities.map(projectCommunity),
            },
            true,
          );
        }
        const res = await invokeRpc<ListUserCommunitiesReq, ListUserCommunitiesRes>({
          toolName: 'couchers_list_communities',
          method: '/org.couchers.api.communities.Communities/ListUserCommunities',
          request: {
            userId: args.user_id ? parseUint32Id(args.user_id, 'user_id') : 0,
            pageSize: clampPageSize(args.page_size),
            pageToken: args.page_token ?? '',
          },
          invoker: unaryInvoker(clients.communities.listUserCommunities, clients.communities),
        });
        return successResult(
          {
            communities: res.communities.map(projectCommunity),
            next_page_token: res.nextPageToken,
          },
          true,
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
