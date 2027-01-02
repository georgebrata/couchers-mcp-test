import { z } from 'zod';
import {
  HostingStatus,
  type LanguageAbility,
  MeetupStatus,
  ParkingDetails,
  SleepingArrangement,
  SmokingLocation,
} from '../gen/api.js';
import { MessageThreadCategory } from '../gen/conversations.js';
import { AttendanceState } from '../gen/events.js';
import { HostRequestStatus } from '../gen/messages.js';
import { PublicTripStatus } from '../gen/public_trips.js';
import { ReferenceType } from '../gen/references.js';
import { HostRequestSortBy, StayRole } from '../gen/requests.js';

/** int64 identifiers travel as strings to avoid IEEE-754 precision loss (PDF §4.3). */
export const idString = z
  .string()
  .regex(/^\d{1,19}$/, 'expected a numeric identifier string')
  .describe('Numeric identifier as a string');

export const usernameOrId = z
  .string()
  .min(1)
  .max(64)
  .describe('Username or numeric user id as a string');

export const pageSize = z
  .number()
  .int()
  .min(1)
  .max(50)
  .default(20)
  .describe('Items per page (max 50)');

export const cursorParam = z
  .string()
  .optional()
  .describe('Opaque pagination cursor from a previous response');

export const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected a yyyy-mm-dd date')
  .describe('Date as yyyy-mm-dd');

/** Builds a friendly-name zod enum that transforms to the proto enum value. */
function enumInput<T extends number>(map: Record<string, T>, description: string) {
  return z
    .enum(Object.keys(map) as [string, ...string[]])
    .transform((v) => map[v] as T)
    .describe(description);
}

/** Reverse lookup: proto enum value → friendly name (falls back to the number). */
export function enumName<T extends number>(map: Record<string, T>, value: T): string {
  for (const [name, v] of Object.entries(map)) {
    if (v === value) return name;
  }
  return String(value);
}

export const HOSTING_STATUS = {
  can_host: HostingStatus.HOSTING_STATUS_CAN_HOST,
  maybe: HostingStatus.HOSTING_STATUS_MAYBE,
  cant_host: HostingStatus.HOSTING_STATUS_CANT_HOST,
} as const;
export const hostingStatusInput = (description: string) => enumInput(HOSTING_STATUS, description);

export const MEETUP_STATUS = {
  wants_to_meetup: MeetupStatus.MEETUP_STATUS_WANTS_TO_MEETUP,
  open_to_meetup: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
  does_not_want_to_meetup: MeetupStatus.MEETUP_STATUS_DOES_NOT_WANT_TO_MEETUP,
} as const;

export const REFERENCE_TYPE = {
  friend: ReferenceType.REFERENCE_TYPE_FRIEND,
  surfed: ReferenceType.REFERENCE_TYPE_SURFED,
  hosted: ReferenceType.REFERENCE_TYPE_HOSTED,
} as const;
export const referenceTypeInput = z
  .array(enumInput(REFERENCE_TYPE, 'Reference type'))
  .max(3)
  .default([])
  .describe('Only include these reference types; empty means all');

export const HOST_REQUEST_STATUS = {
  pending: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
  accepted: HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED,
  declined: HostRequestStatus.HOST_REQUEST_STATUS_DECLINED,
  confirmed: HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED,
  cancelled: HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED,
} as const;
export const hostRequestStatusInput = z
  .array(enumInput(HOST_REQUEST_STATUS, 'Host request status'))
  .max(5)
  .default([])
  .describe('Only include requests with one of these statuses; empty means all');

export const HOST_REQUEST_SORT = {
  last_active: HostRequestSortBy.HOST_REQUEST_SORT_BY_LAST_ACTIVE,
  from_date: HostRequestSortBy.HOST_REQUEST_SORT_BY_FROM_DATE,
} as const;
export const hostRequestSortInput = enumInput(
  HOST_REQUEST_SORT,
  'Sort order for host requests',
).default(HostRequestSortBy.HOST_REQUEST_SORT_BY_LAST_ACTIVE);

export const STAY_ROLE = {
  hosting: StayRole.STAY_ROLE_HOSTING,
  surfing: StayRole.STAY_ROLE_SURFING,
} as const;
/** Optional role filter; omitted means "both" (proto UNSPECIFIED). */
export const stayRoleInput = z
  .enum(['hosting', 'surfing'])
  .optional()
  .transform((v) => (v === undefined ? StayRole.STAY_ROLE_UNSPECIFIED : STAY_ROLE[v]))
  .describe('Stay role; omit for both');

export const THREAD_CATEGORY = {
  chats: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_CHATS,
  hosting: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_HOSTING,
  surfing: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_SURFING,
  my_public_trips: MessageThreadCategory.MESSAGE_THREAD_CATEGORY_MY_PUBLIC_TRIPS,
} as const;
export const threadCategoryInput = z
  .array(enumInput(THREAD_CATEGORY, 'Thread category'))
  .max(4)
  .default([])
  .describe('Thread categories to include; empty means all');

export const PUBLIC_TRIP_STATUS = {
  searching_for_host: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
  closed: PublicTripStatus.PUBLIC_TRIP_STATUS_CLOSED,
} as const;

export const SMOKING_LOCATION = {
  yes: SmokingLocation.SMOKING_LOCATION_YES,
  window: SmokingLocation.SMOKING_LOCATION_WINDOW,
  outside: SmokingLocation.SMOKING_LOCATION_OUTSIDE,
  no: SmokingLocation.SMOKING_LOCATION_NO,
} as const;

export const SLEEPING_ARRANGEMENT = {
  private: SleepingArrangement.SLEEPING_ARRANGEMENT_PRIVATE,
  common: SleepingArrangement.SLEEPING_ARRANGEMENT_COMMON,
  shared_room: SleepingArrangement.SLEEPING_ARRANGEMENT_SHARED_ROOM,
} as const;

export const PARKING_DETAILS = {
  free_onsite: ParkingDetails.PARKING_DETAILS_FREE_ONSITE,
  free_offsite: ParkingDetails.PARKING_DETAILS_FREE_OFFSITE,
  paid_onsite: ParkingDetails.PARKING_DETAILS_PAID_ONSITE,
  paid_offsite: ParkingDetails.PARKING_DETAILS_PAID_OFFSITE,
} as const;

export const ATTENDANCE_STATE = {
  not_going: AttendanceState.ATTENDANCE_STATE_NOT_GOING,
  going: AttendanceState.ATTENDANCE_STATE_GOING,
} as const;

/** Language abilities projected as ISO 639-3 code + fluency name. */
export function languageNames(abilities: LanguageAbility[] | undefined): string[] {
  return (abilities ?? []).map((a) => a.code).filter((c) => c.length > 0);
}
