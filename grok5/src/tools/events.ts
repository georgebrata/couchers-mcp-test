import { z } from 'zod';
import type { Community } from '../gen/communities.js';
import { defineTool } from './define-tool.js';
import {
  communitySchema,
  eventSchema,
  projectCommunity,
  projectEvent,
  projectTrip,
  tripSchema,
} from './projections/events.js';
import { flag, id64, pagination, query, SMALL_PAGE_SIZE } from './schemas.js';

const GET_EVENT = '/org.couchers.api.events.Events/GetEvent';
const TRIPS = '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips';
const USER_TRIPS = '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser';
const USER_COMMUNITIES = '/org.couchers.api.communities.Communities/ListUserCommunities';
const SEARCH_COMMUNITIES = '/org.couchers.api.communities.Communities/SearchCommunities';

const getEvent = defineTool({
  name: 'couchers_get_event',
  title: 'Get event',
  description: 'Get full details of one event: time, venue, attendance counts and organizer.',
  toolset: 'events',
  methods: [GET_EVENT],
  input: z.strictObject({ event_id: id64('Event ID') }),
  output: eventSchema,
  async handler(input, { rpc, text }) {
    return { data: projectEvent(await rpc.call(GET_EVENT, { eventId: input.event_id }), text) };
  },
});

const listPublicTrips = defineTool({
  name: 'couchers_list_public_trips',
  title: 'List public trips',
  description:
    'List public trips posted by travellers looking for a host, either in one community or by one member.',
  toolset: 'events',
  methods: [TRIPS, USER_TRIPS],
  paged: true,
  input: z
    .strictObject({
      community_id: id64('Community whose trips to list').optional(),
      user_id: id64('Member whose trips to list').optional(),
      include_past: flag('Include trips that have ended (only with user_id)'),
      ...pagination(SMALL_PAGE_SIZE),
    })
    .refine((v) => (v.community_id === undefined) !== (v.user_id === undefined), {
      error: 'Provide exactly one of community_id or user_id',
      path: ['community_id'],
    })
    .refine((v) => !(v.include_past && v.community_id !== undefined), {
      error: 'include_past is only supported with user_id',
      path: ['include_past'],
    }),
  output: z.strictObject({ trips: z.array(tripSchema) }),
  async handler(input, { rpc, text, pager }) {
    const page = { pageSize: input.page_size, pageToken: pager.token };
    const r =
      input.community_id !== undefined
        ? await rpc.call(TRIPS, { communityId: input.community_id, ...page })
        : await rpc.call(USER_TRIPS, {
            userId: input.user_id ?? '0',
            includePast: input.include_past,
            ...page,
          });
    const trips = text
      .cap(r.publicTrips, input.page_size, 'trips')
      .map((trip, i) => projectTrip(trip, text, `trips[${i}]`));
    return { data: { trips }, page: pager.next(r.nextPageToken), count: trips.length };
  },
});

const listCommunities = defineTool({
  name: 'couchers_list_communities',
  title: 'List or search communities',
  description:
    'Search communities by name with query, or list the communities of a member. With neither argument, lists my own communities.',
  toolset: 'events',
  methods: [USER_COMMUNITIES, SEARCH_COMMUNITIES],
  paged: true,
  input: z
    .strictObject({
      query: query('Community name to search for (at least 3 characters)', 3).optional(),
      // Upstream declares this field as uint32.
      user_id: id64('Member whose communities to list')
        .refine((v) => Number(v) <= 4_294_967_295, 'user_id is out of range for this tool')
        .optional(),
      ...pagination(SMALL_PAGE_SIZE),
    })
    .refine((v) => v.query === undefined || v.user_id === undefined, {
      error: 'Provide either query or user_id, not both',
      path: ['user_id'],
    }),
  output: z.strictObject({ communities: z.array(communitySchema) }),
  async handler(input, { rpc, text, pager }) {
    let r: { communities: Community[]; nextPageToken: string };
    if (input.query !== undefined) {
      const found = await rpc.call(SEARCH_COMMUNITIES, {
        query: input.query,
        pageSize: input.page_size,
      });
      r = { communities: found.communities, nextPageToken: '' };
    } else {
      r = await rpc.call(USER_COMMUNITIES, {
        userId: Number(input.user_id ?? 0),
        pageSize: input.page_size,
        pageToken: pager.token,
      });
    }
    const communities = text
      .cap(r.communities, input.page_size, 'communities')
      .map((c, i) => projectCommunity(c, text, `communities[${i}]`));
    return { data: { communities }, page: pager.next(r.nextPageToken), count: communities.length };
  },
});

export const eventTools = [getEvent, listPublicTrips, listCommunities];
