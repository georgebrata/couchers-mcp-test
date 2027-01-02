import { z } from 'zod';
import { defineTool } from './define-tool.js';
import {
  pendingReferenceSchema,
  projectPendingReference,
  projectReference,
  referenceSchema,
  referenceType,
} from './projections/users.js';
import { enumList, int, MAX_PAGE_SIZE, pagination, uid64 } from './schemas.js';
import { SEARCH_MAX_PAGES } from './search.js';

const LIST = '/org.couchers.api.references.References/ListReferences';
const PENDING = '/org.couchers.api.references.References/ListPendingReferencesToWrite';

const listReferences = defineTool({
  name: 'couchers_list_references',
  title: 'List references',
  description:
    'List references written by (from_user_id) or about (to_user_id) a member. Type "surfed" means the author stayed with the subject; "hosted" means the author hosted the subject.',
  toolset: 'profiles',
  methods: [LIST],
  paged: true,
  maxPages: SEARCH_MAX_PAGES,
  input: z
    .strictObject({
      from_user_id: uid64('Author of the references').optional(),
      to_user_id: uid64('Subject of the references').optional(),
      types: enumList(referenceType, 'Reference types to include'),
      ...pagination(),
    })
    .refine((v) => v.from_user_id !== undefined || v.to_user_id !== undefined, {
      error: 'Provide from_user_id or to_user_id',
      path: ['to_user_id'],
    }),
  output: z.strictObject({ references: z.array(referenceSchema) }),
  async handler(input, { rpc, text, pager }) {
    const r = await rpc.call(LIST, {
      fromUserId: input.from_user_id ?? '0',
      toUserId: input.to_user_id ?? '0',
      referenceTypeFilter: input.types.map((t) => referenceType.toProto(t)),
      pageSize: input.page_size,
      pageToken: pager.token,
    });
    const references = text
      .cap(r.references, input.page_size, 'references')
      .map((ref, i) => projectReference(ref, text, `references[${i}]`));
    return { data: { references }, page: pager.next(r.nextPageToken), count: references.length };
  },
});

const listPendingReferences = defineTool({
  name: 'couchers_list_pending_references',
  title: 'List references to write',
  description: 'List completed stays for which the signed-in member can still write a reference.',
  toolset: 'profiles',
  methods: [PENDING],
  input: z.strictObject({}),
  output: z.strictObject({ pending: z.array(pendingReferenceSchema), total: int }),
  async handler(_input, { rpc, text }) {
    const { pendingReferences } = await rpc.call(PENDING, {});
    return {
      data: {
        pending: text.cap(pendingReferences, MAX_PAGE_SIZE, 'pending').map(projectPendingReference),
        total: pendingReferences.length,
      },
      count: pendingReferences.length,
    };
  },
});

export const referenceTools = [listReferences, listPendingReferences];
