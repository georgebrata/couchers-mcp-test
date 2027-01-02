import { z } from 'zod';
import { ProfilePublicVisibility, type GetAccountInfoRes } from '../../gen/account.js';
import {
  BirthdateVerificationStatus,
  HostingStatus,
  LanguageAbility_Fluency,
  MeetupStatus,
  ParkingDetails,
  SleepingArrangement,
  SmokingLocation,
  User_FriendshipStatus,
  type FriendRequest,
  type LiteUser,
  type User,
} from '../../gen/api.js';
import {
  ReferenceType,
  type AvailableWriteReferenceType,
  type Reference,
} from '../../gen/references.js';
import type { SearchUser } from '../../gen/search.js';
import type { TextBudget } from '../../security/envelope.js';
import { bool, enumMap, int, optBool, optInt, optStr, str } from '../schemas.js';
import {
  day,
  iso,
  LIST_TEXT_BYTES,
  optId,
  responseRate,
  responseRateSchema,
  SNIPPET_BYTES,
} from './common.js';

export const hostingStatus = enumMap({
  can_host: HostingStatus.HOSTING_STATUS_CAN_HOST,
  maybe: HostingStatus.HOSTING_STATUS_MAYBE,
  cant_host: HostingStatus.HOSTING_STATUS_CANT_HOST,
});
export const meetupStatus = enumMap({
  wants_to_meetup: MeetupStatus.MEETUP_STATUS_WANTS_TO_MEETUP,
  open_to_meetup: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
  does_not_want_to_meetup: MeetupStatus.MEETUP_STATUS_DOES_NOT_WANT_TO_MEETUP,
});
export const fluency = enumMap({
  beginner: LanguageAbility_Fluency.FLUENCY_BEGINNER,
  conversational: LanguageAbility_Fluency.FLUENCY_CONVERSATIONAL,
  fluent: LanguageAbility_Fluency.FLUENCY_FLUENT,
});
export const referenceType = enumMap({
  friend: ReferenceType.REFERENCE_TYPE_FRIEND,
  surfed: ReferenceType.REFERENCE_TYPE_SURFED,
  hosted: ReferenceType.REFERENCE_TYPE_HOSTED,
});
const friendship = enumMap({
  not_friends: User_FriendshipStatus.NOT_FRIENDS,
  friends: User_FriendshipStatus.FRIENDS,
  pending: User_FriendshipStatus.PENDING,
  self: User_FriendshipStatus.NA,
});
const sleeping = enumMap({
  private: SleepingArrangement.SLEEPING_ARRANGEMENT_PRIVATE,
  common: SleepingArrangement.SLEEPING_ARRANGEMENT_COMMON,
  shared_room: SleepingArrangement.SLEEPING_ARRANGEMENT_SHARED_ROOM,
});
const smoking = enumMap({
  yes: SmokingLocation.SMOKING_LOCATION_YES,
  window: SmokingLocation.SMOKING_LOCATION_WINDOW,
  outside: SmokingLocation.SMOKING_LOCATION_OUTSIDE,
  no: SmokingLocation.SMOKING_LOCATION_NO,
});
const parking = enumMap({
  free_onsite: ParkingDetails.PARKING_DETAILS_FREE_ONSITE,
  free_offsite: ParkingDetails.PARKING_DETAILS_FREE_OFFSITE,
  paid_onsite: ParkingDetails.PARKING_DETAILS_PAID_ONSITE,
  paid_offsite: ParkingDetails.PARKING_DETAILS_PAID_OFFSITE,
});
const visibility = enumMap({
  nothing: ProfilePublicVisibility.PROFILE_PUBLIC_VISIBILITY_NOTHING,
  map_only: ProfilePublicVisibility.PROFILE_PUBLIC_VISIBILITY_MAP_ONLY,
  limited: ProfilePublicVisibility.PROFILE_PUBLIC_VISIBILITY_LIMITED,
  most: ProfilePublicVisibility.PROFILE_PUBLIC_VISIBILITY_MOST,
  full: ProfilePublicVisibility.PROFILE_PUBLIC_VISIBILITY_FULL,
});

const identity = { user_id: str, username: str, name: str };

export const identitySchema = z.strictObject(identity);
export const projectIdentity = (u: User, t: TextBudget, p = 'user') => ({
  user_id: u.userId,
  username: t.line(u.username, `${p}.username`, 64),
  name: t.line(u.name, `${p}.name`),
});

const summary = {
  ...identity,
  city: optStr,
  strongly_verified: bool,
  unavailable: optBool.describe('True when this account is no longer available'),
};
export const userSummarySchema = z.strictObject(summary);

export function projectSummary(
  u: LiteUser | User,
  t: TextBudget,
  p = 'user',
): z.input<typeof userSummarySchema> {
  return {
    user_id: u.userId,
    username: t.line(u.username, `${p}.username`, 64),
    name: t.line(u.name, `${p}.name`),
    city: t.optionalLine(u.city, `${p}.city`),
    strongly_verified: u.hasStrongVerification,
    unavailable: u.isGhost || undefined,
  };
}

const homeSchema = z.strictObject({
  max_guests: optInt,
  last_minute: optBool,
  sleeping_arrangement: sleeping.output,
  sleeping_details: optStr,
  about_place: optStr,
  area: optStr,
  house_rules: optStr,
  other_host_info: optStr,
  has_pets: optBool,
  accepts_pets: optBool,
  pet_details: optStr,
  has_kids: optBool,
  accepts_kids: optBool,
  has_housemates: optBool,
  housemate_details: optStr,
  wheelchair_accessible: optBool,
  smoking_allowed: smoking.output,
  smokes_at_home: optBool,
  drinking_allowed: optBool,
  parking: optBool,
  parking_details: parking.output,
  camping_ok: optBool,
});

const activity = {
  hosting_status: hostingStatus.output,
  meetup_status: meetupStatus.output,
  num_references: int,
  response_rate: responseRateSchema,
  last_active: optStr.describe('Approximate date of last activity'),
};

export const profileSchema = z.strictObject({
  ...summary,
  ...activity,
  age: optInt,
  pronouns: optStr,
  occupation: optStr,
  timezone: optStr,
  joined: optStr,
  friendship: friendship.output,
  languages: z.array(z.strictObject({ code: str, fluency: fluency.output })),
  about_me: optStr,
  home: homeSchema.optional(),
});

function projectHome(u: User, t: TextBudget): z.input<typeof homeSchema> {
  const text = (v: string | undefined, f: string) => t.optionalText(v, `home.${f}`, 4096);
  return {
    max_guests: u.maxGuests,
    last_minute: u.lastMinute,
    sleeping_arrangement: sleeping.toName(u.sleepingArrangement),
    sleeping_details: text(u.sleepingDetails, 'sleeping_details'),
    about_place: text(u.aboutPlace, 'about_place'),
    area: text(u.area, 'area'),
    house_rules: text(u.houseRules, 'house_rules'),
    other_host_info: text(u.otherHostInfo, 'other_host_info'),
    has_pets: u.hasPets,
    accepts_pets: u.acceptsPets,
    pet_details: text(u.petDetails, 'pet_details'),
    has_kids: u.hasKids,
    accepts_kids: u.acceptsKids,
    has_housemates: u.hasHousemates,
    housemate_details: text(u.housemateDetails, 'housemate_details'),
    wheelchair_accessible: u.wheelchairAccessible,
    smoking_allowed: smoking.toName(u.smokingAllowed),
    smokes_at_home: u.smokesAtHome,
    drinking_allowed: u.drinkingAllowed,
    parking: u.parking,
    parking_details: parking.toName(u.parkingDetails),
    camping_ok: u.campingOk,
  };
}

export function projectProfile(
  u: User,
  t: TextBudget,
  includeHome: boolean,
): z.input<typeof profileSchema> {
  return {
    ...projectSummary(u, t),
    hosting_status: hostingStatus.toName(u.hostingStatus),
    meetup_status: meetupStatus.toName(u.meetupStatus),
    num_references: u.numReferences,
    response_rate: responseRate(u.responseRate),
    last_active: day(u.lastActive),
    age: u.age || undefined,
    pronouns: t.optionalLine(u.pronouns, 'pronouns', 64),
    occupation: t.optionalLine(u.occupation, 'occupation'),
    timezone: t.optionalLine(u.timezone, 'timezone', 64),
    joined: day(u.joined),
    friendship: friendship.toName(u.friends),
    languages: t.cap(u.languageAbilities, 20, 'languages').map((l) => ({
      code: t.line(l.code, 'languages.code', 16),
      fluency: fluency.toName(l.fluency),
    })),
    about_me: t.optionalText(u.aboutMe, 'about_me', 2048),
    home: includeHome ? projectHome(u, t) : undefined,
  };
}

export const searchUserSchema = z.strictObject({ ...summary, ...activity, snippet: optStr });

export function projectSearchUser(
  u: SearchUser,
  t: TextBudget,
  p: string,
): z.input<typeof searchUserSchema> {
  return {
    user_id: u.userId,
    username: t.line(u.username, `${p}.username`, 64),
    name: t.line(u.name, `${p}.name`),
    city: t.optionalLine(u.city, `${p}.city`),
    strongly_verified: u.hasStrongVerification,
    hosting_status: hostingStatus.toName(u.hostingStatus),
    meetup_status: meetupStatus.toName(u.meetupStatus),
    num_references: u.numReferences,
    response_rate: responseRate(u.responseRate),
    last_active: day(u.lastActive),
    snippet: t.optionalText(u.profileSnippet, `${p}.snippet`, SNIPPET_BYTES),
  };
}

export const accountSchema = z.strictObject({
  username: str,
  timezone: optStr,
  ui_language: optStr,
  profile_complete: bool,
  my_home_complete: bool,
  phone_verified: bool,
  strongly_verified: bool,
  birthdate_verified: bool,
  profile_public_visibility: visibility.output,
  contact: z.strictObject({ email: optStr, phone: optStr }).optional(),
});

export function projectAccount(
  a: GetAccountInfoRes,
  t: TextBudget,
  includeContact: boolean,
): z.input<typeof accountSchema> {
  return {
    username: t.line(a.username, 'username', 64),
    timezone: t.optionalLine(a.timezone, 'timezone', 64),
    ui_language: t.optionalLine(a.uiLanguagePreference, 'ui_language', 16),
    profile_complete: a.profileComplete,
    my_home_complete: a.myHomeComplete,
    phone_verified: a.phoneVerified,
    strongly_verified: a.hasStrongVerification,
    birthdate_verified:
      a.birthdateVerificationStatus ===
      BirthdateVerificationStatus.BIRTHDATE_VERIFICATION_STATUS_VERIFIED,
    profile_public_visibility: visibility.toName(a.profilePublicVisibility),
    contact: includeContact
      ? {
          email: t.optionalLine(a.email, 'contact.email', 320),
          phone: t.optionalLine(a.displayPhone, 'contact.phone', 40),
        }
      : undefined,
  };
}

export const friendRequestSchema = z.strictObject({ friend_request_id: str, user_id: str });
export const projectFriendRequest = (r: FriendRequest) => ({
  friend_request_id: r.friendRequestId,
  user_id: r.userId,
});

export const referenceSchema = z.strictObject({
  reference_id: str,
  from_user_id: str,
  to_user_id: str,
  type: referenceType.output,
  text: str,
  written: optStr,
  host_request_id: optStr,
});

export function projectReference(
  r: Reference,
  t: TextBudget,
  p: string,
): z.input<typeof referenceSchema> {
  return {
    reference_id: r.referenceId,
    from_user_id: r.fromUserId,
    to_user_id: r.toUserId,
    type: referenceType.toName(r.referenceType),
    text: t.text(r.text, `${p}.text`, LIST_TEXT_BYTES * 2),
    written: day(r.writtenTime),
    host_request_id: optId(r.hostRequestId),
  };
}

export const pendingReferenceSchema = z.strictObject({
  host_request_id: str,
  type: referenceType.output,
  expires: optStr,
});
export const projectPendingReference = (r: AvailableWriteReferenceType) => ({
  host_request_id: r.hostRequestId,
  type: referenceType.toName(r.referenceType),
  expires: iso(r.timeExpires),
});
