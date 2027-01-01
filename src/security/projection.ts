import type { GetAccountInfoRes } from '../gen/account.js';
import type { LiteUser, PingRes, User } from '../gen/api.js';
import type { Community } from '../gen/communities.js';
import type { GroupChat, MessageThread } from '../gen/conversations.js';
import type { Event } from '../gen/events.js';
import type { Message } from '../gen/messages.js';
import type { Notification } from '../gen/notifications.js';
import type { PublicTrip } from '../gen/public_trips.js';
import type { Reference } from '../gen/references.js';
import type { HostRequest } from '../gen/requests.js';
import type { SearchUser } from '../gen/search.js';
import { sanitizeOptionalText, sanitizeText } from './sanitize.js';

function iso(value: Date | undefined): string | undefined {
  return value ? value.toISOString() : undefined;
}

function textField(value: string | undefined): { text: string; truncated: boolean } | undefined {
  return sanitizeOptionalText(value);
}

export function projectPing(res: PingRes): Record<string, unknown> {
  return {
    username: res.user?.username,
    unseen_message_count: res.unseenMessageCount,
    unseen_sent_host_request_count: res.unseenSentHostRequestCount,
    unseen_received_host_request_count: res.unseenReceivedHostRequestCount,
    pending_friend_request_count: res.pendingFriendRequestCount,
    unseen_notification_count: res.unseenNotificationCount,
    unseen_hosting_host_request_count: res.unseenHostingHostRequestCount,
    unseen_surfing_host_request_count: res.unseenSurfingHostRequestCount,
    unseen_public_trip_offer_count: res.unseenPublicTripOfferCount,
  };
}

export function projectAccount(res: GetAccountInfoRes, includeContact: boolean): Record<string, unknown> {
  const projected: Record<string, unknown> = {
    username: res.username,
    timezone: res.timezone,
    profile_complete: res.profileComplete,
    my_home_complete: res.myHomeComplete,
    phone_verified: res.phoneVerified,
    has_strong_verification: res.hasStrongVerification,
    ui_language_preference: res.uiLanguagePreference,
    is_volunteer: res.isVolunteer,
  };
  if (includeContact) {
    projected['email'] = res.email;
    projected['display_phone'] = res.displayPhone;
  }
  return projected;
}

export function projectLiteUser(user: LiteUser): Record<string, unknown> {
  return {
    user_id: user.userId,
    username: user.username,
    name: user.name,
    city: user.city,
    age: user.age,
    has_strong_verification: user.hasStrongVerification,
    is_ghost: user.isGhost,
  };
}

export function projectUser(user: User, includeHome: boolean): Record<string, unknown> {
  const about = sanitizeText(user.aboutMe);
  const projected: Record<string, unknown> = {
    user_id: user.userId,
    username: user.username,
    name: user.name,
    city: user.city,
    timezone: user.timezone,
    hosting_status: user.hostingStatus,
    meetup_status: user.meetupStatus,
    num_references: user.numReferences,
    languages: user.languageAbilities.map((item) => ({ code: item.code, fluency: item.fluency })),
    about_me: about.text,
    about_me_truncated: about.truncated,
    has_strong_verification: user.hasStrongVerification,
    is_ghost: user.isGhost,
  };
  if (includeHome) {
    const home = sanitizeText(user.aboutPlace);
    projected['about_place'] = home.text;
    projected['about_place_truncated'] = home.truncated;
    projected['max_guests'] = user.maxGuests;
    projected['sleeping_arrangement'] = user.sleepingArrangement;
  }
  return projected;
}

export function projectSearchUser(user: SearchUser): Record<string, unknown> {
  const snippet = sanitizeText(user.profileSnippet);
  return {
    user_id: user.userId,
    username: user.username,
    name: user.name,
    city: user.city,
    hosting_status: user.hostingStatus,
    meetup_status: user.meetupStatus,
    num_references: user.numReferences,
    profile_snippet: snippet.text,
    profile_snippet_truncated: snippet.truncated,
    has_strong_verification: user.hasStrongVerification,
  };
}

export function projectHostRequest(
  request: HostRequest,
  includeMessages: boolean,
): Record<string, unknown> {
  const projected: Record<string, unknown> = {
    host_request_id: request.hostRequestId,
    surfer_user_id: request.surferUserId,
    host_user_id: request.hostUserId,
    status: request.status,
    created: iso(request.created),
    response_deadline: iso(request.responseDeadline),
    from_date: request.fromDate,
    to_date: request.toDate,
    timezone: request.timezone,
    hosting_city: request.hostingCity,
    is_archived: request.isArchived,
    unseen_message_count: request.unseenMessageCount,
    public_trip_id: request.publicTripId,
  };
  if (includeMessages && request.latestMessage) {
    projected['latest_message'] = projectMessage(request.latestMessage);
  }
  return projected;
}

export function projectGroupChat(chat: GroupChat, includeMessages: boolean): Record<string, unknown> {
  const projected: Record<string, unknown> = {
    group_chat_id: chat.groupChatId,
    title: chat.title,
    member_user_ids: chat.memberUserIds,
    is_dm: chat.isDm,
    unseen_message_count: chat.unseenMessageCount,
    is_archived: chat.isArchived,
    can_message: chat.canMessage,
  };
  if (includeMessages && chat.latestMessage) {
    projected['latest_message'] = projectMessage(chat.latestMessage);
  }
  return projected;
}

export function projectThread(thread: MessageThread, includeMessages: boolean): Record<string, unknown> {
  if (thread.groupChat) {
    return { kind: 'group_chat', group_chat: projectGroupChat(thread.groupChat, includeMessages) };
  }
  if (thread.hostRequest) {
    return { kind: 'host_request', host_request: projectHostRequest(thread.hostRequest, includeMessages) };
  }
  return { kind: 'unknown' };
}

export function projectMessage(message: Message): Record<string, unknown> {
  const body = textField(message.text?.text);
  return {
    message_id: message.messageId,
    author_user_id: message.authorUserId,
    time: iso(message.time),
    text: body?.text,
    text_truncated: body?.truncated ?? false,
    host_request_status: message.hostRequestStatusChanged?.status,
  };
}

export function projectEvent(event: Event, includeAddress: boolean): Record<string, unknown> {
  const content = sanitizeText(event.content);
  const location: Record<string, unknown> = {};
  if (event.location) {
    if (includeAddress) {
      location['address'] = event.location.address;
    }
    location['has_coordinates'] = true;
  }
  return {
    event_id: event.eventId,
    title: event.title,
    slug: event.slug,
    content: content.text,
    content_truncated: content.truncated,
    timezone: event.timezone,
    start_time: iso(event.startTime),
    end_time: iso(event.endTime),
    going_count: event.goingCount,
    organizer_count: event.organizerCount,
    creator_user_id: event.creatorUserId,
    is_cancelled: event.isCancelled,
    attendance_state: event.attendanceState,
    location,
  };
}

export function projectPublicTrip(trip: PublicTrip): Record<string, unknown> {
  const description = sanitizeText(trip.description);
  return {
    trip_id: trip.tripId,
    community_id: trip.communityId,
    community_name: trip.communityName,
    community_slug: trip.communitySlug,
    from_date: trip.fromDate,
    to_date: trip.toDate,
    timezone: trip.timezone,
    status: trip.status,
    description: description.text,
    description_truncated: description.truncated,
    user: trip.user ? projectLiteUser({
      userId: trip.user.userId,
      isGhost: trip.user.isGhost,
      username: trip.user.username,
      name: trip.user.name,
      city: trip.user.city,
      age: trip.user.age,
      avatarUrl: trip.user.avatarUrl,
      avatarThumbnailUrl: trip.user.avatarThumbnailUrl,
      lat: 0,
      lng: 0,
      radius: 0,
      hasStrongVerification: trip.user.hasStrongVerification,
    }) : undefined,
  };
}

export function projectCommunity(community: Community): Record<string, unknown> {
  const description = sanitizeText(community.description);
  return {
    community_id: community.communityId,
    name: community.name,
    slug: community.slug,
    description: description.text,
    description_truncated: description.truncated,
    member: community.member,
    member_count: community.memberCount,
    timezone: community.timezone,
    node_type: community.nodeType,
  };
}

export function projectReference(reference: Reference): Record<string, unknown> {
  const text = sanitizeText(reference.text);
  return {
    reference_id: reference.referenceId,
    from_user_id: reference.fromUserId,
    to_user_id: reference.toUserId,
    reference_type: reference.referenceType,
    text: text.text,
    text_truncated: text.truncated,
    written_time: iso(reference.writtenTime),
    host_request_id: reference.hostRequestId,
  };
}

export function projectNotification(notification: Notification): Record<string, unknown> {
  const title = sanitizeText(notification.title);
  const body = sanitizeText(notification.body);
  return {
    notification_id: notification.notificationId,
    created: iso(notification.created),
    topic: notification.topic,
    action: notification.action,
    title: title.text,
    title_truncated: title.truncated,
    body: body.text,
    body_truncated: body.truncated,
    is_seen: notification.isSeen,
  };
}
