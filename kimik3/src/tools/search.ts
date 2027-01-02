import { z } from 'zod';
import { defineTool } from './define-tool.js';
import { projectEvent, eventSchema } from './projections/events.js';
import { projectSearchUser, searchUserSchema } from './projections/users.js';
import { cursorParam, hostingStatusInput, pageSize } from './schemas.js';

const USER_SEARCH = '/org.couchers.api.search.Search/UserSearchV2' as const;
const EVENT_SEARCH = '/org.couchers.api.search.Search/EventSearch' as const;

const areaInput = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    radius_km: z.number().positive().max(2000),
  })
  .describe('Circular area to search within');

export const searchUsersTool = defineTool({
  name: 'couchers_search_users',
  title: 'Search members',
  description:
    'Searches hosts and members with filters, without scraping. Returns one page ' +
    'of minimal member summaries; pass the returned cursor for the next page. ' +
    'Never used for bulk harvesting.',
  toolset: 'profiles',
  methods: [USER_SEARCH],
  paged: true,
  input: z.object({
    query: z.string().max(200).optional().describe('Free-text query (optional)'),
    search_in_area: areaInput.optional(),
    search_in_community_id: z
      .string()
      .regex(/^\d+$/)
      .optional()
      .describe('Restrict to a community id'),
    hosting_status_filter: z
      .array(hostingStatusInput('Hosting status'))
      .max(3)
      .default([])
      .describe('Only include these hosting statuses; empty means all'),
    guests: z.number().int().min(1).max(20).optional(),
    only_with_references: z.boolean().default(false),
    only_with_strong_verification: z.boolean().default(false),
    age_min: z.number().int().min(18).max(120).optional(),
    age_max: z.number().int().min(18).max(120).optional(),
    page_size: pageSize,
    cursor: cursorParam,
  }),
  output: z.object({
    results: z.array(searchUserSchema),
  }),
  async handler(input, ctx) {
    const searchIn = input.search_in_area
      ? {
          $case: 'searchInArea' as const,
          searchInArea: {
            lat: input.search_in_area.lat,
            lng: input.search_in_area.lng,
            radius: input.search_in_area.radius_km * 1000,
          },
        }
      : input.search_in_community_id
        ? {
            $case: 'searchInCommunityId' as const,
            searchInCommunityId: input.search_in_community_id,
          }
        : undefined;
    const res = await ctx.rpc.call(USER_SEARCH, {
      exactlyUserIds: [],
      ...(input.query !== undefined ? { query: input.query } : {}),
      queryNameOnly: false,
      ...(searchIn ? { searchIn } : {}),
      hostingStatusFilter: input.hosting_status_filter,
      smokingLocationFilter: [],
      sleepingArrangementFilter: [],
      parkingDetailsFilter: [],
      meetupStatusFilter: [],
      languageAbilityFilter: [],
      ...(input.guests !== undefined ? { guests: input.guests } : {}),
      onlyWithReferences: input.only_with_references,
      onlyWithStrongVerification: input.only_with_strong_verification,
      ...(input.age_min !== undefined ? { ageMin: input.age_min } : {}),
      ...(input.age_max !== undefined ? { ageMax: input.age_max } : {}),
      sameGenderOnly: false,
      pageSize: input.page_size,
      pageToken: ctx.pager.token,
    });
    return {
      data: { results: res.results.map((u) => projectSearchUser(u, ctx.text)) },
      page: ctx.pager.next(res.nextPageToken, { total: res.totalItems }),
    };
  },
});

export const searchEventsTool = defineTool({
  name: 'couchers_search_events',
  title: 'Search events',
  description:
    'Finds community events by text, date range, area or community. Returns one ' +
    'page of event summaries.',
  toolset: 'events',
  methods: [EVENT_SEARCH],
  paged: true,
  input: z.object({
    query: z.string().max(200).optional(),
    past: z.boolean().default(false).describe('Paginate backwards into past events'),
    my_communities: z.boolean().default(false).describe("Only events in the member's communities"),
    attending: z.boolean().default(false).describe('Only events the member is attending'),
    after: z
      .string()
      .datetime({ offset: true })
      .optional()
      .describe('Start of time range (ISO 8601)'),
    before: z
      .string()
      .datetime({ offset: true })
      .optional()
      .describe('End of time range (ISO 8601)'),
    search_in_area: areaInput.optional(),
    search_in_community_id: z
      .string()
      .regex(/^\d+$/)
      .optional()
      .describe('Restrict to a community id'),
    page_size: pageSize,
    cursor: cursorParam,
  }),
  output: z.object({
    events: z.array(eventSchema),
  }),
  async handler(input, ctx) {
    const searchIn = input.search_in_area
      ? {
          $case: 'searchInArea' as const,
          searchInArea: {
            lat: input.search_in_area.lat,
            lng: input.search_in_area.lng,
            radius: input.search_in_area.radius_km * 1000,
          },
        }
      : input.search_in_community_id
        ? {
            $case: 'searchInCommunityId' as const,
            searchInCommunityId: input.search_in_community_id,
          }
        : undefined;
    const res = await ctx.rpc.call(EVENT_SEARCH, {
      past: input.past,
      ...(input.query !== undefined ? { query: input.query } : {}),
      queryTitleOnly: false,
      subscribed: false,
      attending: input.attending,
      organizing: false,
      myCommunities: input.my_communities,
      includeCancelled: false,
      ...(searchIn ? { searchIn } : {}),
      ...(input.after !== undefined ? { after: new Date(input.after) } : {}),
      ...(input.before !== undefined ? { before: new Date(input.before) } : {}),
      excludeAttending: false,
      pageSize: input.page_size,
      pagination: { $case: 'pageToken', pageToken: ctx.pager.token },
    });
    return {
      data: { events: res.events.map((e) => projectEvent(e, ctx.text)) },
      page: ctx.pager.next(res.nextPageToken, { total: res.totalItems }),
    };
  },
});
