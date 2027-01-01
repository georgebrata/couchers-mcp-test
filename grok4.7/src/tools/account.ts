import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { getRuntime } from '../runtime.js';
import { projectAccount } from '../security/projection.js';
import { invokeRpc, unaryInvoker } from './invoke.js';
import type { GetAccountInfoRes } from '../gen/account.js';
import type { Empty } from '../gen/google/protobuf/empty.js';
import { errorResult, READ_ONLY_ANNOTATIONS, successResult } from './result.js';

export function registerAccountTools(server: McpServer): void {
  const { clients } = getRuntime().grpc;
  server.registerTool(
    'couchers_get_account_info',
    {
      description:
        'Get account metadata for the authenticated member. Email and phone are omitted unless include_contact=true.',
      inputSchema: z.object({
        include_contact: z.boolean().default(false),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ include_contact }) => {
      try {
        const res = await invokeRpc<Empty, GetAccountInfoRes>({
          toolName: 'couchers_get_account_info',
          method: '/org.couchers.api.account.Account/GetAccountInfo',
          request: {},
          invoker: unaryInvoker(clients.account.getAccountInfo, clients.account),
        });
        return successResult(projectAccount(res, include_contact), include_contact);
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
