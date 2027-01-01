import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { clampPageSize, parseDecimalId } from '../ids.js';
import { getRuntime } from '../runtime.js';
import { projectPublicTrip } from '../security/projection.js';
import { invokeRpc, unaryInvoker } from './invoke.js';
import type {
  ListPublicTripsByUserReq,
  ListPublicTripsByUserRes,
  ListPublicTripsReq,
  ListPublicTripsRes,
} from '../gen/public_trips.js';
import { errorResult, READ_ONLY_ANNOTATIONS, successResult } from './result.js';

export function registerTripTools(server: McpServer): void {
  const { clients } = getRuntime().grpc;
  server.registerTool(
    'couchers_list_public_trips',
    {
      description: 'List public trips in a community or by a member. Provide exactly one of community_id or user_id.',
      inputSchema: z.object({
        community_id: z.string().optional(),
        user_id: z.string().optional(),
        include_past: z.boolean().default(false),
        page_size: z.number().int().min(1).max(50).optional(),
        page_token: z.string().optional(),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        const hasCommunity = Boolean(args.community_id);
        const hasUser = Boolean(args.user_id);
        if (hasCommunity === hasUser) {
          throw new Error('Provide exactly one of community_id or user_id');
        }
        if (args.community_id) {
          const res = await invokeRpc<ListPublicTripsReq, ListPublicTripsRes>({
            toolName: 'couchers_list_public_trips',
            method: '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
            request: {
              communityId: parseDecimalId(args.community_id, 'community_id'),
              pageSize: clampPageSize(args.page_size),
              pageToken: args.page_token ?? '',
            },
            invoker: unaryInvoker(clients.publicTrips.listPublicTrips, clients.publicTrips),
          });
          return successResult(
            {
              public_trips: res.publicTrips.map(projectPublicTrip),
              next_page_token: res.nextPageToken,
            },
            true,
          );
        }
        const res = await invokeRpc<ListPublicTripsByUserReq, ListPublicTripsByUserRes>({
          toolName: 'couchers_list_public_trips',
          method: '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
          request: {
            userId: parseDecimalId(args.user_id ?? '', 'user_id'),
            pageSize: clampPageSize(args.page_size),
            pageToken: args.page_token ?? '',
            statusesIn: [],
            ascending: false,
            includePast: args.include_past,
          },
          invoker: unaryInvoker(clients.publicTrips.listPublicTripsByUser, clients.publicTrips),
        });
        return successResult(
          {
            public_trips: res.publicTrips.map(projectPublicTrip),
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
