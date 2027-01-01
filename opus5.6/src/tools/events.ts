import * as z from 'zod/v4';
import type {
  Community,
  ListUserCommunitiesRes,
  SearchCommunitiesRes,
} from '../gen/communities.js';
import type { Event } from '../gen/events.js';
import type { ListPublicTripsByUserRes, ListPublicTripsRes } from '../gen/public_trips.js';
import type { EventSearchRes } from '../gen/search.js';
import { pageFromToken } from '../security/envelope.js';
import { idSchema, pageSizeSchema, pageTokenSchema, type ToolSpec } from './define-tool.js';
import { viewCommunity } from './views/community.js';
import { viewEvent } from './views/event.js';
import { viewTrip } from './views/trip.js';

const eventItem = z.strictObject({
  event_id: z.string(),
  title: z.string().optional(),
  slug: z.string(),
  content: z.string().optional(),
  address: z.string().optional(),
  timezone: z.string(),
  start_time: z.string().optional(),
  end_time: z.string().optional(),
  is_cancelled: z.boolean(),
  is_deleted: z.boolean(),
  creator_user_id: z.string(),
  attendance_state: z.string(),
  going_count: z.number(),
  organizer_count: z.number(),
});

const searchEventsInput = z
  .strictObject({
    query: z.string().optional(),
    past: z.boolean().default(false),
    my_communities: z.boolean().default(false),
    attending: z.boolean().default(false),
    after: z.string().optional(),
    before: z.string().optional(),
    include_cancelled: z.boolean().default(false),
    community_id: idSchema.optional(),
    area: z.strictObject({ lat: z.number(), lng: z.number(), radius: z.number() }).optional(),
    bounding_box: z
      .strictObject({
        lat_min: z.number(),
        lat_max: z.number(),
        lng_min: z.number(),
        lng_max: z.number(),
      })
      .optional(),
    page_size: pageSizeSchema(10, 50),
    page_token: pageTokenSchema,
  })
  .refine(
    (value) =>
      [value.community_id, value.area, value.bounding_box].filter((item) => item !== undefined)
        .length <= 1,
    { message: 'Provide at most one of community_id, area, or bounding_box' },
  );

export const searchEventsTool: ToolSpec<z.ZodObject, z.ZodObject> = {
  name: 'couchers_search_events',
  title: 'Search events',
  description:
    'Use this when you need to find Couchers events. Provide at most one location filter.',
  toolset: 'events',
  rpcs: ['/org.couchers.api.search.Search/EventSearch'],
  input: searchEventsInput,
  output: z.strictObject({
    events: z.array(eventItem),
    total_items: z.number(),
  }),
  run: async (input, ctx) => {
    const parsed = searchEventsInput.parse(input);
    const searchIn =
      parsed.community_id !== undefined
        ? { $case: 'searchInCommunityId' as const, value: parsed.community_id }
        : parsed.area !== undefined
          ? { $case: 'searchInArea' as const, value: parsed.area }
          : parsed.bounding_box !== undefined
            ? {
                $case: 'searchInRectangle' as const,
                value: {
                  latMin: parsed.bounding_box.lat_min,
                  latMax: parsed.bounding_box.lat_max,
                  lngMin: parsed.bounding_box.lng_min,
                  lngMax: parsed.bounding_box.lng_max,
                },
              }
            : undefined;
    const response = await ctx.gateway.call<Record<string, unknown>, EventSearchRes>(
      '/org.couchers.api.search.Search/EventSearch',
      {
        past: parsed.past,
        query: parsed.query,
        queryTitleOnly: false,
        subscribed: false,
        attending: parsed.attending,
        organizing: false,
        myCommunities: parsed.my_communities,
        includeCancelled: parsed.include_cancelled,
        after: parsed.after,
        before: parsed.before,
        pageSize: parsed.page_size,
        pagination: { $case: 'pageToken', value: parsed.page_token },
        excludeAttending: false,
        ...(searchIn === undefined ? {} : { searchIn }),
      },
      'couchers_search_events',
      ctx.signal,
    );
    const truncated: string[] = [];
    return {
      data: {
        events: response.events.map((event, index) =>
          viewEvent(event, truncated, `data.events.${index}`, 'list'),
        ),
        total_items: response.totalItems,
      },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

const getEventInput = z.strictObject({ event_id: idSchema });

export const getEventTool: ToolSpec<typeof getEventInput, z.ZodObject> = {
  name: 'couchers_get_event',
  title: 'Get event',
  description: 'Use this when you need one Couchers event by id. Coordinates are omitted.',
  toolset: 'events',
  rpcs: ['/org.couchers.api.events.Events/GetEvent'],
  input: getEventInput,
  output: eventItem,
  run: async (input, ctx) => {
    const event = await ctx.gateway.call<{ eventId: string }, Event>(
      '/org.couchers.api.events.Events/GetEvent',
      { eventId: input.event_id },
      'couchers_get_event',
      ctx.signal,
    );
    const truncated: string[] = [];
    return { data: viewEvent(event, truncated, 'data', 'record'), truncated_fields: truncated };
  },
};

const tripsInput = z
  .strictObject({
    community_id: idSchema.optional(),
    user_id: idSchema.optional(),
    include_past: z.boolean().default(false),
    page_size: pageSizeSchema(20, 25),
    page_token: pageTokenSchema,
  })
  .refine((value) => (value.community_id === undefined) !== (value.user_id === undefined), {
    message: 'Provide exactly one of community_id or user_id',
  })
  .refine((value) => !value.include_past || value.user_id !== undefined, {
    message: 'include_past is only valid with user_id',
  });

export const listPublicTripsTool: ToolSpec<z.ZodObject, z.ZodObject> = {
  name: 'couchers_list_public_trips',
  title: 'List public trips',
  description:
    'Use this when you need public trips for one community or one user. include_past works only with user_id.',
  toolset: 'events',
  rpcs: [
    '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
    '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
  ],
  input: tripsInput,
  output: z.strictObject({
    trips: z.array(
      z.strictObject({
        trip_id: z.string(),
        user_id: z.string().optional(),
        community_id: z.string(),
        community_name: z.string(),
        from_date: z.string(),
        to_date: z.string(),
        timezone: z.string(),
        description: z.string().optional(),
        status: z.string(),
        same_gender_only: z.boolean(),
      }),
    ),
  }),
  run: async (input, ctx) => {
    const parsed = tripsInput.parse(input);
    const truncated: string[] = [];
    if (parsed.community_id !== undefined) {
      const response = await ctx.gateway.call<Record<string, unknown>, ListPublicTripsRes>(
        '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
        {
          communityId: parsed.community_id,
          pageSize: parsed.page_size,
          pageToken: parsed.page_token,
        },
        'couchers_list_public_trips',
        ctx.signal,
      );
      return {
        data: {
          trips: response.publicTrips.map((trip, index) =>
            viewTrip(trip, truncated, `data.trips.${index}`),
          ),
        },
        page: pageFromToken(response.nextPageToken),
        truncated_fields: truncated,
      };
    }
    const response = await ctx.gateway.call<Record<string, unknown>, ListPublicTripsByUserRes>(
      '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
      {
        userId: parsed.user_id,
        pageSize: parsed.page_size,
        pageToken: parsed.page_token,
        statusesIn: [],
        ascending: false,
        includePast: parsed.include_past,
      },
      'couchers_list_public_trips',
      ctx.signal,
    );
    return {
      data: {
        trips: response.publicTrips.map((trip, index) =>
          viewTrip(trip, truncated, `data.trips.${index}`),
        ),
      },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

const communitiesInput = z
  .strictObject({
    user_id: idSchema.optional(),
    query: z.string().min(3).optional(),
    page_size: pageSizeSchema(20, 25),
    page_token: pageTokenSchema,
  })
  .refine((value) => !(value.user_id !== undefined && value.query !== undefined), {
    message: 'Provide user_id or query, not both',
  });

export const listCommunitiesTool: ToolSpec<z.ZodObject, z.ZodObject> = {
  name: 'couchers_list_communities',
  title: 'List communities',
  description:
    'Use this when you need a member’s communities, or to search communities by a query of at least 3 characters. Search returns one page.',
  toolset: 'events',
  rpcs: [
    '/org.couchers.api.communities.Communities/ListUserCommunities',
    '/org.couchers.api.communities.Communities/SearchCommunities',
  ],
  input: communitiesInput,
  output: z.strictObject({
    communities: z.array(
      z.strictObject({
        community_id: z.string(),
        name: z.string().optional(),
        slug: z.string(),
        description: z.string().optional(),
        member: z.boolean(),
        admin: z.boolean(),
        member_count: z.number(),
        timezone: z.string(),
      }),
    ),
  }),
  run: async (input, ctx) => {
    const parsed = communitiesInput.parse(input);
    const truncated: string[] = [];
    const map = (communities: Community[]) =>
      communities.map((community, index) =>
        viewCommunity(community, truncated, `data.communities.${index}`),
      );
    if (parsed.query !== undefined) {
      const response = await ctx.gateway.call<Record<string, unknown>, SearchCommunitiesRes>(
        '/org.couchers.api.communities.Communities/SearchCommunities',
        { query: parsed.query, pageSize: parsed.page_size },
        'couchers_list_communities',
        ctx.signal,
      );
      return { data: { communities: map(response.communities) }, truncated_fields: truncated };
    }
    const response = await ctx.gateway.call<Record<string, unknown>, ListUserCommunitiesRes>(
      '/org.couchers.api.communities.Communities/ListUserCommunities',
      {
        userId: parsed.user_id === undefined ? 0 : Number(parsed.user_id),
        pageSize: parsed.page_size,
        pageToken: parsed.page_token,
      },
      'couchers_list_communities',
      ctx.signal,
    );
    return {
      data: { communities: map(response.communities) },
      page: pageFromToken(response.nextPageToken),
      truncated_fields: truncated,
    };
  },
};

export const eventTools = [
  searchEventsTool,
  getEventTool,
  listPublicTripsTool,
  listCommunitiesTool,
];
