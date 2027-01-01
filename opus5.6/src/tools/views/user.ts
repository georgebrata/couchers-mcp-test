import type { LiteUser, User } from '../../gen/api.js';
import { cleanOptional } from '../../security/sanitize.js';

export interface UserView {
  readonly user_id: string;
  readonly is_ghost: boolean;
  readonly username?: string | undefined;
  readonly name?: string | undefined;
  readonly city?: string | undefined;
  readonly hometown?: string | undefined;
  readonly timezone?: string | undefined;
  readonly verification?: number | undefined;
  readonly community_standing?: number | undefined;
  readonly num_references?: number | undefined;
  readonly joined?: string | undefined;
  readonly last_active?: string | undefined;
  readonly hosting_status?: string | undefined;
  readonly meetup_status?: string | undefined;
  readonly about_me?: string | undefined;
  readonly things_i_like?: string | undefined;
  readonly regions_visited?: readonly string[] | undefined;
  readonly regions_lived?: readonly string[] | undefined;
  readonly friends?: string | undefined;
  readonly has_strong_verification?: boolean | undefined;
  readonly age?: number | undefined;
  readonly gender?: string | undefined;
  readonly pronouns?: string | undefined;
  readonly occupation?: string | undefined;
  readonly education?: string | undefined;
  readonly about_place?: string | undefined;
  readonly additional_information?: string | undefined;
  readonly house_rules?: string | undefined;
  readonly sleeping_details?: string | undefined;
  readonly area?: string | undefined;
  readonly other_host_info?: string | undefined;
}

export const viewUser = (
  user: User,
  options: { includeDetails: boolean; includeHome: boolean },
  truncated: string[],
): UserView => {
  if (user.isGhost) {
    return { user_id: user.userId, is_ghost: true };
  }
  const view: UserView = {
    user_id: user.userId,
    is_ghost: false,
    username: user.username,
    name: cleanOptional(user.name, 'list', 'data.name', truncated),
    city: user.city,
    hometown: user.hometown,
    timezone: user.timezone,
    verification: user.verification,
    community_standing: user.communityStanding,
    num_references: user.numReferences,
    ...(user.joined === undefined ? {} : { joined: user.joined }),
    ...(user.lastActive === undefined ? {} : { last_active: user.lastActive }),
    hosting_status: user.hostingStatus,
    meetup_status: user.meetupStatus,
    about_me: cleanOptional(user.aboutMe, 'record', 'data.about_me', truncated),
    things_i_like: cleanOptional(user.thingsILike, 'record', 'data.things_i_like', truncated),
    regions_visited: user.regionsVisited,
    regions_lived: user.regionsLived,
    friends: user.friends,
    has_strong_verification: user.hasStrongVerification,
  };
  if (options.includeDetails) {
    Object.assign(view, {
      age: user.age,
      gender: user.gender,
      pronouns: user.pronouns,
      occupation: cleanOptional(user.occupation, 'list', 'data.occupation', truncated),
      education: cleanOptional(user.education, 'record', 'data.education', truncated),
      additional_information: cleanOptional(
        user.additionalInformation,
        'record',
        'data.additional_information',
        truncated,
      ),
    });
  }
  if (options.includeHome) {
    Object.assign(view, {
      about_place: cleanOptional(user.aboutPlace, 'record', 'data.about_place', truncated),
      house_rules: cleanOptional(user.houseRules, 'record', 'data.house_rules', truncated),
      sleeping_details: cleanOptional(
        user.sleepingDetails,
        'record',
        'data.sleeping_details',
        truncated,
      ),
      area: cleanOptional(user.area, 'record', 'data.area', truncated),
      other_host_info: cleanOptional(
        user.otherHostInfo,
        'record',
        'data.other_host_info',
        truncated,
      ),
    });
  }
  return view;
};

export const viewLiteUser = (user: LiteUser, truncated: string[], path: string) => ({
  user_id: user.userId,
  is_ghost: user.isGhost,
  username: user.username,
  name: cleanOptional(user.name, 'list', `${path}.name`, truncated),
  city: user.city,
  has_strong_verification: user.hasStrongVerification,
});
