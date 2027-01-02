import { z } from 'zod';
import { NodeType, type Community } from '../../gen/communities.js';
import { AttendanceState, DayOfWeek, type Event } from '../../gen/events.js';
import { PublicTripStatus, type PublicTrip } from '../../gen/public_trips.js';
import type { TextBudget } from '../../security/envelope.js';
import { bool, enumMap, int, optInt, optStr, str } from '../schemas.js';
import { iso, LIST_TEXT_BYTES, optDate, optId, SNIPPET_BYTES } from './common.js';
import { projectSummary, userSummarySchema } from './users.js';

const attendance = enumMap({
  going: AttendanceState.ATTENDANCE_STATE_GOING,
  not_going: AttendanceState.ATTENDANCE_STATE_NOT_GOING,
});
const weekday = enumMap({
  monday: DayOfWeek.DAY_OF_WEEK_MONDAY,
  tuesday: DayOfWeek.DAY_OF_WEEK_TUESDAY,
  wednesday: DayOfWeek.DAY_OF_WEEK_WEDNESDAY,
  thursday: DayOfWeek.DAY_OF_WEEK_THURSDAY,
  friday: DayOfWeek.DAY_OF_WEEK_FRIDAY,
  saturday: DayOfWeek.DAY_OF_WEEK_SATURDAY,
  sunday: DayOfWeek.DAY_OF_WEEK_SUNDAY,
});
const tripStatus = enumMap({
  searching_for_host: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
  closed: PublicTripStatus.PUBLIC_TRIP_STATUS_CLOSED,
});
const nodeType = enumMap({
  world: NodeType.NODE_TYPE_WORLD,
  macroregion: NodeType.NODE_TYPE_MACROREGION,
  region: NodeType.NODE_TYPE_REGION,
  subregion: NodeType.NODE_TYPE_SUBREGION,
  locality: NodeType.NODE_TYPE_LOCALITY,
  sublocality: NodeType.NODE_TYPE_SUBLOCALITY,
});

const eventBase = {
  event_id: str,
  title: str,
  start_time: optStr,
  end_time: optStr,
  timezone: optStr,
  address: optStr,
  cancelled: bool,
  going_count: int,
  my_attendance: attendance.output,
  i_organize: bool,
  description: optStr,
};

export const eventSummarySchema = z.strictObject(eventBase);

export function projectEventSummary(
  e: Event,
  t: TextBudget,
  p: string,
  maxBytes = SNIPPET_BYTES,
): z.input<typeof eventSummarySchema> {
  return {
    event_id: e.eventId,
    title: t.line(e.title, `${p}.title`),
    start_time: iso(e.startTime),
    end_time: iso(e.endTime),
    timezone: t.optionalLine(e.timezone, `${p}.timezone`, 64),
    address: t.optionalLine(e.location?.address, `${p}.address`, 300),
    cancelled: e.isCancelled,
    going_count: e.goingCount,
    my_attendance: attendance.toName(e.attendanceState),
    i_organize: e.organizer,
    description: t.optionalText(e.content, `${p}.description`, maxBytes),
  };
}

export const eventSchema = z.strictObject({
  ...eventBase,
  url: str,
  location: z.strictObject({ lat: z.number(), lng: z.number() }).optional(),
  created: optStr,
  last_edited: optStr,
  creator_user_id: optStr,
  owner: z.strictObject({ kind: z.enum(['user', 'community', 'group']), id: str }).optional(),
  organizer_count: int,
  subscriber_count: int,
  i_subscribe: bool,
  recurrence: z
    .strictObject({ weekday: weekday.output, every_n_weeks: int, ends_on: optStr })
    .optional(),
});

function owner(o: Event['owner']): z.input<typeof eventSchema>['owner'] {
  switch (o?.$case) {
    case 'ownerUserId':
      return { kind: 'user', id: o.ownerUserId };
    case 'ownerCommunityId':
      return { kind: 'community', id: o.ownerCommunityId };
    case 'ownerGroupId':
      return { kind: 'group', id: o.ownerGroupId };
    default:
      return undefined;
  }
}

export function projectEvent(e: Event, t: TextBudget): z.input<typeof eventSchema> {
  const weekly = e.recurrence?.rule?.weekly;
  const slug = /^[a-z0-9-]{1,120}$/.test(e.slug) ? `/${e.slug}` : '/e';
  return {
    ...projectEventSummary(e, t, 'event', 8192),
    url: `https://couchers.org/event/${e.eventId}${slug}`,
    location: e.location ? { lat: e.location.lat, lng: e.location.lng } : undefined,
    created: iso(e.created),
    last_edited: iso(e.lastEdited),
    creator_user_id: optId(e.creatorUserId),
    owner: owner(e.owner),
    organizer_count: e.organizerCount,
    subscriber_count: e.subscriberCount,
    i_subscribe: e.subscriber,
    recurrence: weekly && {
      weekday: weekday.toName(weekly.dayOfWeek),
      every_n_weeks: weekly.weeklyInterval,
      ends_on: optDate(e.recurrence?.endsOnDate ?? ''),
    },
  };
}

export const tripSchema = z.strictObject({
  trip_id: str,
  traveller: userSummarySchema.optional(),
  community_id: str,
  community_name: optStr,
  from_date: optStr,
  to_date: optStr,
  timezone: optStr,
  status: tripStatus.output,
  description: optStr,
  created: optStr,
  offers_count: optInt,
  my_host_request_id: optStr,
});

export function projectTrip(
  trip: PublicTrip,
  t: TextBudget,
  p: string,
): z.input<typeof tripSchema> {
  return {
    trip_id: trip.tripId,
    traveller: trip.user && projectSummary(trip.user, t, `${p}.traveller`),
    community_id: trip.communityId,
    community_name: t.optionalLine(trip.communityName, `${p}.community_name`),
    from_date: optDate(trip.fromDate),
    to_date: optDate(trip.toDate),
    timezone: t.optionalLine(trip.timezone, `${p}.timezone`, 64),
    status: tripStatus.toName(trip.status),
    description: t.optionalText(trip.description, `${p}.description`, LIST_TEXT_BYTES),
    created: iso(trip.created),
    offers_count: trip.offersCount,
    my_host_request_id: optId(trip.viewerHostRequestId),
  };
}

export const communitySchema = z.strictObject({
  community_id: str,
  name: str,
  slug: optStr,
  type: nodeType.output,
  parents: z.array(str).describe('Enclosing communities, broadest first'),
  description: optStr,
  timezone: optStr,
  member_count: int,
  is_member: bool,
  has_local_features: bool.describe('Whether events, discussions and public trips are enabled'),
});

export function projectCommunity(
  c: Community,
  t: TextBudget,
  p: string,
): z.input<typeof communitySchema> {
  return {
    community_id: c.communityId,
    name: t.line(c.name, `${p}.name`),
    slug: t.optionalLine(c.slug, `${p}.slug`, 120),
    type: nodeType.toName(c.nodeType),
    parents: t
      .cap(c.parents, 10, `${p}.parents`)
      .flatMap(({ parent }) =>
        parent?.$case === 'community' ? [t.line(parent.community.name, `${p}.parents`)] : [],
      ),
    description: t.optionalText(c.description, `${p}.description`, SNIPPET_BYTES),
    timezone: t.optionalLine(c.timezone, `${p}.timezone`, 64),
    member_count: c.memberCount,
    is_member: c.member,
    has_local_features: c.smallCommunityFeaturesEnabled,
  };
}
