import { z } from 'zod';
import { type Community } from '../../gen/communities.js';
import { type Event } from '../../gen/events.js';
import { type PublicTrip } from '../../gen/public_trips.js';
import { type Reference } from '../../gen/references.js';
import { type TextBudget } from '../../security/envelope.js';
import { enumName, ATTENDANCE_STATE, PUBLIC_TRIP_STATUS, REFERENCE_TYPE } from '../schemas.js';
import { isoDateTime, toIso } from './common.js';

/** Events, public trips, communities and references projections. */

export const eventSchema = z.object({
  event_id: z.string(),
  title: z.string(),
  slug: z.string(),
  content: z.string().describe('Member-authored description (untrusted)'),
  is_cancelled: z.boolean(),
  start_time: isoDateTime.optional(),
  end_time: isoDateTime.optional(),
  timezone: z.string(),
  location: z
    .object({
      address: z.string(),
    })
    .optional(),
  creator_user_id: z.string(),
  attendance_state: z.string(),
  going_count: z.number().int().nonnegative(),
  organizer_count: z.number().int().nonnegative(),
  subscriber_count: z.number().int().nonnegative(),
  community_id: z.string().optional(),
});

export function projectEvent(event: Event, text: TextBudget): z.infer<typeof eventSchema> {
  const owner = event.owner;
  return {
    event_id: event.eventId,
    title: text.field(event.title, 512),
    slug: event.slug,
    content: text.field(event.content),
    is_cancelled: event.isCancelled,
    ...(toIso(event.startTime) ? { start_time: toIso(event.startTime) } : {}),
    ...(toIso(event.endTime) ? { end_time: toIso(event.endTime) } : {}),
    timezone: event.timezone,
    ...(event.location ? { location: { address: text.field(event.location.address, 512) } } : {}),
    creator_user_id: event.creatorUserId,
    attendance_state: enumName(ATTENDANCE_STATE, event.attendanceState),
    going_count: event.goingCount,
    organizer_count: event.organizerCount,
    subscriber_count: event.subscriberCount,
    ...(owner?.$case === 'ownerCommunityId' ? { community_id: owner.ownerCommunityId } : {}),
  };
}

export const publicTripSchema = z.object({
  trip_id: z.string(),
  user_id: z.string().optional(),
  username: z.string().optional(),
  community_id: z.string(),
  community_name: z.string().optional(),
  from_date: z.string(),
  to_date: z.string(),
  timezone: z.string(),
  description: z.string().describe('Member-authored description (untrusted)'),
  status: z.string(),
  created: isoDateTime.optional(),
});

export function projectPublicTrip(
  trip: PublicTrip,
  text: TextBudget,
): z.infer<typeof publicTripSchema> {
  return {
    trip_id: trip.tripId,
    ...(trip.user ? { user_id: trip.user.userId, username: trip.user.username } : {}),
    community_id: trip.communityId,
    ...(trip.communityName ? { community_name: trip.communityName } : {}),
    from_date: trip.fromDate,
    to_date: trip.toDate,
    timezone: trip.timezone,
    description: text.field(trip.description, 2048),
    status: enumName(PUBLIC_TRIP_STATUS, trip.status),
    ...(toIso(trip.created) ? { created: toIso(trip.created) } : {}),
  };
}

export const communitySchema = z.object({
  community_id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().describe('Community description (untrusted)'),
  member_count: z.number().int().nonnegative(),
  member: z.boolean(),
  admin: z.boolean(),
});

export function projectCommunity(
  community: Community,
  text: TextBudget,
): z.infer<typeof communitySchema> {
  return {
    community_id: community.communityId,
    name: community.name,
    slug: community.slug,
    description: text.field(community.description, 1024),
    member_count: community.memberCount,
    member: community.member,
    admin: community.admin,
  };
}

export const referenceSchema = z.object({
  reference_id: z.string(),
  from_user_id: z.string(),
  to_user_id: z.string(),
  reference_type: z.string(),
  text: z.string().describe('Member-authored reference text (untrusted)'),
  written_time: isoDateTime.optional(),
  host_request_id: z.string().optional(),
});

export function projectReference(
  reference: Reference,
  text: TextBudget,
): z.infer<typeof referenceSchema> {
  return {
    reference_id: reference.referenceId,
    from_user_id: reference.fromUserId,
    to_user_id: reference.toUserId,
    reference_type: enumName(REFERENCE_TYPE, reference.referenceType),
    text: text.field(reference.text),
    ...(toIso(reference.writtenTime) ? { written_time: toIso(reference.writtenTime) } : {}),
    ...(reference.hostRequestId !== '' && reference.hostRequestId !== '0'
      ? { host_request_id: reference.hostRequestId }
      : {}),
  };
}
