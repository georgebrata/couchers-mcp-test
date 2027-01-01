import type { HostRequest } from '../../gen/requests.js';
import { viewMessage } from './message.js';

export const viewHostRequest = (
  request: HostRequest,
  includeMessages: boolean,
  path: string,
  truncated: string[],
  list: boolean,
) => ({
  host_request_id: request.hostRequestId,
  surfer_user_id: request.surferUserId,
  host_user_id: request.hostUserId,
  status: request.status,
  ...(request.created === undefined ? {} : { created: request.created }),
  from_date: request.fromDate,
  to_date: request.toDate,
  timezone: request.timezone,
  hosting_city: request.hostingCity,
  unseen_message_count: request.unseenMessageCount,
  ...(request.publicTripId === undefined ? {} : { public_trip_id: request.publicTripId }),
  ...(list
    ? {}
    : {
        is_archived: request.isArchived,
        ...(request.responseDeadline === undefined
          ? {}
          : { response_deadline: request.responseDeadline }),
      }),
  ...(request.latestMessage === undefined
    ? {}
    : {
        latest_message: viewMessage(
          request.latestMessage,
          includeMessages,
          `${path}.latest_message`,
          truncated,
        ),
      }),
});
