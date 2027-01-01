import type { Community } from '../../gen/communities.js';
import { cleanOptional } from '../../security/sanitize.js';

export const viewCommunity = (community: Community, truncated: string[], path: string) => ({
  community_id: community.communityId,
  name: cleanOptional(community.name, 'list', `${path}.name`, truncated),
  slug: community.slug,
  description: cleanOptional(community.description, 'list', `${path}.description`, truncated),
  member: community.member,
  admin: community.admin,
  member_count: community.memberCount,
  timezone: community.timezone,
});
