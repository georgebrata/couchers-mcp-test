import { z } from 'zod';
import {
  User_FriendshipStatus,
  type FriendRequest,
  type LiteUser,
  type User,
} from '../../gen/api.js';
import { type SearchUser } from '../../gen/search.js';
import { type TextBudget } from '../../security/envelope.js';
import { enumName, HOSTING_STATUS, MEETUP_STATUS } from '../schemas.js';
import { isoDateTime, languageAbilitySchema, projectLanguageAbilities, toIso } from './common.js';

/**
 * Minimal-field member projections (PDF §6.3): no home addresses, no contact
 * details, no precise coordinates, no avatar URLs (rendered image URLs are a
 * cross-tool exfiltration vector, PDF §6.2).
 */

export const liteUserSchema = z.object({
  user_id: z.string(),
  username: z.string(),
  city: z.string(),
  age: z.number().int().nonnegative().optional(),
  has_strong_verification: z.boolean(),
});

export function projectLiteUser(user: LiteUser): z.infer<typeof liteUserSchema> {
  return {
    user_id: user.userId,
    username: user.username,
    city: user.city,
    ...(user.age > 0 ? { age: user.age } : {}),
    has_strong_verification: user.hasStrongVerification,
  };
}

export const userProfileSchema = z.object({
  user_id: z.string(),
  username: z.string(),
  city: z.string(),
  hometown: z.string().optional(),
  age: z.number().int().nonnegative().optional(),
  gender: z.string().optional(),
  pronouns: z.string().optional(),
  hosting_status: z.string(),
  meetup_status: z.string(),
  verification: z.number().min(0).max(1),
  community_standing: z.number().optional(),
  num_references: z.number().int().nonnegative(),
  languages: z.array(languageAbilitySchema),
  joined: isoDateTime.optional(),
  last_active: isoDateTime.optional(),
  about_me: z.string().describe('Member-authored free text (untrusted)'),
  occupation: z.string().optional(),
  education: z.string().optional(),
  friendship: z.string(),
  max_guests: z.number().int().optional(),
  last_minute: z.boolean().optional(),
  // Only present when include_home=true (PDF §6.3 narrow flag)
  about_place: z.string().optional(),
  house_rules: z.string().optional(),
  sleeping_arrangement: z.string().optional(),
});

const FRIENDSHIP_NAME: Readonly<Record<number, string>> = {
  [User_FriendshipStatus.NOT_FRIENDS]: 'not_friends',
  [User_FriendshipStatus.FRIENDS]: 'friends',
  [User_FriendshipStatus.PENDING]: 'pending',
  [User_FriendshipStatus.NA]: 'self',
};

export interface ProjectUserOptions {
  readonly includeHome?: boolean;
}

export function projectUser(
  user: User,
  text: TextBudget,
  options: ProjectUserOptions = {},
): z.infer<typeof userProfileSchema> {
  const base: z.infer<typeof userProfileSchema> = {
    user_id: user.userId,
    username: user.username,
    city: user.city,
    ...(user.hometown ? { hometown: user.hometown } : {}),
    ...(user.age > 0 ? { age: user.age } : {}),
    ...(user.gender ? { gender: user.gender } : {}),
    ...(user.pronouns ? { pronouns: user.pronouns } : {}),
    hosting_status: enumName(HOSTING_STATUS, user.hostingStatus),
    meetup_status: enumName(MEETUP_STATUS, user.meetupStatus),
    verification: Math.min(1, Math.max(0, user.verification)),
    ...(user.communityStanding > 0 ? { community_standing: user.communityStanding } : {}),
    num_references: user.numReferences,
    languages: projectLanguageAbilities(user.languageAbilities),
    ...(toIso(user.joined) ? { joined: toIso(user.joined) } : {}),
    ...(toIso(user.lastActive) ? { last_active: toIso(user.lastActive) } : {}),
    about_me: text.field(user.aboutMe),
    ...(user.occupation ? { occupation: text.field(user.occupation, 512) } : {}),
    ...(user.education ? { education: text.field(user.education, 512) } : {}),
    friendship: FRIENDSHIP_NAME[user.friends] ?? 'unknown',
    ...(user.maxGuests !== undefined ? { max_guests: user.maxGuests } : {}),
    ...(user.lastMinute !== undefined ? { last_minute: user.lastMinute } : {}),
  };
  if (options.includeHome) {
    if (user.aboutPlace) base.about_place = text.field(user.aboutPlace);
    if (user.houseRules) base.house_rules = text.field(user.houseRules);
    if (user.sleepingDetails) base.sleeping_arrangement = text.field(user.sleepingDetails, 1024);
  }
  return base;
}

export const searchUserSchema = z.object({
  user_id: z.string(),
  username: z.string(),
  city: z.string(),
  age: z.number().int().nonnegative().optional(),
  hosting_status: z.string(),
  meetup_status: z.string(),
  num_references: z.number().int().nonnegative(),
  has_strong_verification: z.boolean(),
  profile_snippet: z.string().describe('Member-authored snippet (untrusted)'),
  last_active: isoDateTime.optional(),
});

export function projectSearchUser(
  user: SearchUser,
  text: TextBudget,
): z.infer<typeof searchUserSchema> {
  return {
    user_id: user.userId,
    username: user.username,
    city: user.city,
    ...(user.age > 0 ? { age: user.age } : {}),
    hosting_status: enumName(HOSTING_STATUS, user.hostingStatus),
    meetup_status: enumName(MEETUP_STATUS, user.meetupStatus),
    num_references: user.numReferences,
    has_strong_verification: user.hasStrongVerification,
    profile_snippet: text.field(user.profileSnippet, 1024),
    ...(toIso(user.lastActive) ? { last_active: toIso(user.lastActive) } : {}),
  };
}

export const friendRequestSchema = z.object({
  friend_request_id: z.string(),
  user_id: z.string(),
  sent: z.boolean().describe('True when the authenticated member sent this request'),
});

export function projectFriendRequest(request: FriendRequest): z.infer<typeof friendRequestSchema> {
  return {
    friend_request_id: request.friendRequestId,
    user_id: request.userId,
    sent: request.sent,
  };
}
