import type { Event } from '../../gen/events.js';
import { cleanOptional } from '../../security/sanitize.js';

export const viewEvent = (
  event: Event,
  truncated: string[],
  path: string,
  kind: 'record' | 'list',
) => ({
  event_id: event.eventId,
  title: cleanOptional(event.title, 'list', `${path}.title`, truncated),
  slug: event.slug,
  content: cleanOptional(event.content, kind, `${path}.content`, truncated),
  address: event.location?.address,
  timezone: event.timezone,
  ...(event.startTime === undefined ? {} : { start_time: event.startTime }),
  ...(event.endTime === undefined ? {} : { end_time: event.endTime }),
  is_cancelled: event.isCancelled,
  is_deleted: event.isDeleted,
  creator_user_id: event.creatorUserId,
  attendance_state: event.attendanceState,
  going_count: event.goingCount,
  organizer_count: event.organizerCount,
});
