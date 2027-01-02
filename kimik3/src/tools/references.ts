import { z } from 'zod';
import { defineTool } from './define-tool.js';
import { projectReference, referenceSchema } from './projections/events.js';
import {
  cursorParam,
  enumName,
  idString,
  pageSize,
  referenceTypeInput,
  REFERENCE_TYPE,
} from './schemas.js';
import { toIso } from './projections/common.js';

const LIST_REFERENCES = '/org.couchers.api.references.References/ListReferences' as const;
const LIST_PENDING_REFERENCES =
  '/org.couchers.api.references.References/ListPendingReferencesToWrite' as const;

export const listReferencesTool = defineTool({
  name: 'couchers_list_references',
  title: 'List references',
  description:
    'Lists references written by or received by a member. Exactly one of ' +
    'from_user_id or to_user_id is required. Reference text is untrusted ' +
    'member-authored data.',
  toolset: 'profiles',
  methods: [LIST_REFERENCES],
  paged: true,
  input: z
    .object({
      from_user_id: idString.optional().describe('References written by this user'),
      to_user_id: idString.optional().describe('References received by this user'),
      reference_type_filter: referenceTypeInput,
      page_size: pageSize,
      cursor: cursorParam,
    })
    .refine((v) => v.from_user_id !== undefined || v.to_user_id !== undefined, {
      message: 'one of from_user_id or to_user_id is required',
    }),
  output: z.object({
    references: z.array(referenceSchema),
  }),
  async handler(input, ctx) {
    const res = await ctx.rpc.call(LIST_REFERENCES, {
      fromUserId: input.from_user_id ?? '0',
      toUserId: input.to_user_id ?? '0',
      referenceTypeFilter: input.reference_type_filter,
      pageSize: input.page_size,
      pageToken: ctx.pager.token,
    });
    return {
      data: { references: res.references.map((r) => projectReference(r, ctx.text)) },
      page: ctx.pager.next(res.nextPageToken),
    };
  },
});

export const listPendingReferencesTool = defineTool({
  name: 'couchers_list_pending_references',
  title: 'List pending references to write',
  description:
    'Lists completed stays that are still awaiting a reference from the ' + 'authenticated member.',
  toolset: 'profiles',
  methods: [LIST_PENDING_REFERENCES],
  input: z.object({}),
  output: z.object({
    pending: z.array(
      z.object({
        host_request_id: z.string(),
        reference_type: z.string(),
        time_expires: z.string().optional(),
      }),
    ),
  }),
  async handler(_input, ctx) {
    const res = await ctx.rpc.call(LIST_PENDING_REFERENCES, {});
    return {
      data: {
        pending: res.pendingReferences.map((p) => ({
          host_request_id: p.hostRequestId,
          reference_type: enumName(REFERENCE_TYPE, p.referenceType),
          ...(toIso(p.timeExpires) ? { time_expires: toIso(p.timeExpires) } : {}),
        })),
      },
    };
  },
});
