import type { PublicTrip } from '../../gen/public_trips.js';
import { cleanOptional } from '../../security/sanitize.js';

export const viewTrip = (trip: PublicTrip, truncated: string[], path: string) => ({
  trip_id: trip.tripId,
  user_id: trip.user?.userId,
  community_id: trip.communityId,
  community_name: trip.communityName,
  from_date: trip.fromDate,
  to_date: trip.toDate,
  timezone: trip.timezone,
  description: cleanOptional(trip.description, 'list', `${path}.description`, truncated),
  status: trip.status,
  same_gender_only: trip.sameGenderOnly,
});
