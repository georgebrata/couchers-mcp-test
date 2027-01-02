import { z } from 'zod';
import type { EventSearchReq, RectArea } from '../gen/search.js';
import { defineTool } from './define-tool.js';
import { eventSummarySchema, projectEventSummary } from './projections/events.js';
import {
  fluency,
  hostingStatus,
  meetupStatus,
  projectSearchUser,
  searchUserSchema,
} from './projections/users.js';
import { area, enumList, flag, id64, pagination, query, timestamp, type Area } from './schemas.js';

const USER_SEARCH = '/org.couchers.api.search.Search/UserSearchV2';
const EVENT_SEARCH = '/org.couchers.api.search.Search/EventSearch';
export const SEARCH_MAX_PAGES = 10;

const KM_PER_DEGREE = 111.32;
const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

/** UserSearchV2 accepts only rectangles, so the circle becomes its bounding box. */
export function areaToRect({ lat, lng, radius_km }: Area): RectArea {
  const dLat = radius_km / KM_PER_DEGREE;
  const dLng = dLat / Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
  return {
    latMin: clamp(lat - dLat, 90),
    latMax: clamp(lat + dLat, 90),
    lngMin: clamp(lng - dLng, 180),
    lngMax: clamp(lng + dLng, 180),
  };
}

const searchUsers = defineTool({
  name: 'couchers_search_users',
  title: 'Search members and hosts',
  description:
    'Search Couchers members or hosts by text and/or area. Returns one page of short summaries. At most 10 pages per search; narrow the filters to find more relevant people.',
  toolset: 'profiles',
  methods: [USER_SEARCH],
  paged: true,
  maxPages: SEARCH_MAX_PAGES,
  input: z
    .strictObject({
      query: query('Text to search for in profiles', 2).optional(),
      name_only: flag('Match the query against names and usernames only'),
      area: area(2, 100).optional(),
      hosting_status: enumList(hostingStatus, 'Hosting statuses to include'),
      meetup_status: enumList(meetupStatus, 'Meetup statuses to include'),
      guests: z.number().int().min(1).max(20).optional().describe('Minimum number of guests'),
      only_with_references: flag('Only members who have references'),
      only_with_strong_verification: flag('Only strongly verified members'),
      languages: z
        .array(z.string().regex(/^[a-z]{3}$/, 'must be an ISO 639-3 code such as "eng"'))
        .max(5)
        .default([])
        .describe('ISO 639-3 codes of languages spoken at conversational level or better'),
      wheelchair_accessible: flag('Only wheelchair accessible homes'),
      last_minute: flag('Only hosts open to last-minute requests'),
      ...pagination(),
    })
    .refine((v) => v.query !== undefined || v.area !== undefined, {
      error: 'Provide a query or an area',
      path: ['query'],
    }),
  output: z.strictObject({ users: z.array(searchUserSchema) }),
  async handler(input, { rpc, text, pager }) {
    const r = await rpc.call(USER_SEARCH, {
      query: input.query,
      queryNameOnly: input.name_only,
      searchIn: input.area && {
        $case: 'searchInRectangle',
        searchInRectangle: areaToRect(input.area),
      },
      hostingStatusFilter: input.hosting_status.map((s) => hostingStatus.toProto(s)),
      meetupStatusFilter: input.meetup_status.map((s) => meetupStatus.toProto(s)),
      guests: input.guests,
      onlyWithReferences: input.only_with_references,
      onlyWithStrongVerification: input.only_with_strong_verification,
      languageAbilityFilter: input.languages.map((code) => ({
        code,
        fluency: fluency.toProto('conversational'),
      })),
      wheelchairAccessible: input.wheelchair_accessible || undefined,
      lastMinute: input.last_minute || undefined,
      pageSize: input.page_size,
      pageToken: pager.token,
    });
    const users = text
      .cap(r.results, input.page_size, 'users')
      .map((u, i) => projectSearchUser(u, text, `users[${i}]`));
    return {
      data: { users },
      page: pager.next(r.nextPageToken, { total: r.totalItems }),
      count: users.length,
    };
  },
});

const searchEvents = defineTool({
  name: 'couchers_search_events',
  title: 'Search events',
  description:
    'Search Couchers community events by text, date, area or community. Returns upcoming events unless past is true.',
  toolset: 'events',
  methods: [EVENT_SEARCH],
  paged: true,
  input: z
    .strictObject({
      query: query('Text in the title, description or address').optional(),
      past: flag('Search past events'),
      my_communities: flag('Include events in my communities'),
      attending: flag('Include events I am attending'),
      organizing: flag('Include events I organize'),
      after: timestamp('Starts after').optional(),
      before: timestamp('Ends before').optional(),
      area: area(1, 500).optional(),
      community_id: id64('Community to search in').optional(),
      ...pagination(),
    })
    .refine((v) => !(v.area && v.community_id), {
      error: 'Provide either area or community_id, not both',
      path: ['community_id'],
    })
    .refine((v) => !v.after || !v.before || Date.parse(v.after) < Date.parse(v.before), {
      error: 'after must be earlier than before',
      path: ['before'],
    }),
  output: z.strictObject({ events: z.array(eventSummarySchema) }),
  async handler(input, { rpc, text, pager }) {
    let searchIn: EventSearchReq['searchIn'];
    if (input.area) {
      const { lat, lng, radius_km } = input.area;
      searchIn = { $case: 'searchInArea', searchInArea: { lat, lng, radius: radius_km * 1000 } };
    } else if (input.community_id) {
      searchIn = { $case: 'searchInCommunityId', searchInCommunityId: input.community_id };
    }
    const r = await rpc.call(EVENT_SEARCH, {
      query: input.query,
      past: input.past,
      myCommunities: input.my_communities,
      attending: input.attending,
      organizing: input.organizing,
      after: input.after ? new Date(input.after) : undefined,
      before: input.before ? new Date(input.before) : undefined,
      searchIn,
      pageSize: input.page_size,
      pagination: pager.token ? { $case: 'pageToken', pageToken: pager.token } : undefined,
    });
    const events = text
      .cap(r.events, input.page_size, 'events')
      .map((e, i) => projectEventSummary(e, text, `events[${i}]`));
    return {
      data: { events },
      page: pager.next(r.nextPageToken, { total: r.totalItems }),
      count: events.length,
    };
  },
});

export const searchTools = [searchUsers, searchEvents];
