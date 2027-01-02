import { GetAccountInfoRes, ProfilePublicVisibility } from '../../src/gen/account.js';
import {
  BirthdateVerificationStatus,
  HostingStatus,
  LanguageAbility_Fluency,
  LiteUser,
  MeetupStatus,
  SleepingArrangement,
  SmokingLocation,
  User,
  User_FriendshipStatus,
} from '../../src/gen/api.js';
import { Community, NodeType } from '../../src/gen/communities.js';
import { Parent } from '../../src/gen/groups.js';
import { GroupChat } from '../../src/gen/conversations.js';
import { AttendanceState, DayOfWeek, Event } from '../../src/gen/events.js';
import { HostRequestStatus, Message } from '../../src/gen/messages.js';
import { Notification } from '../../src/gen/notifications.js';
import { PublicTrip, PublicTripStatus } from '../../src/gen/public_trips.js';
import { Reference, ReferenceType } from '../../src/gen/references.js';
import { HostRequest } from '../../src/gen/requests.js';
import { SearchUser } from '../../src/gen/search.js';

/** Values that must never reach default output. */
export const CANARY = {
  email: 'canary.owner@example.com',
  phone: '+40 700 000 111',
  lat: 44.4268,
  lng: 26.1025,
  gender: 'canary-gender',
  avatar: 'https://media.example.com/canary-avatar.jpg',
  message: 'CANARY-PRIVATE-MESSAGE',
  home: 'CANARY-HOME-DETAIL',
  security: 'CANARY-SECURITY-NOTICE',
};

/** Larger than Number.MAX_SAFE_INTEGER to prove 64-bit IDs survive. */
export const BIG_ID = '9007199254740993';
export const ME = '1001';
export const FRIEND = '1002';

export const T0 = new Date('2027-01-10T18:00:00Z');
export const T1 = new Date('2027-01-10T21:00:00Z');

export const user = (id = FRIEND, username = 'maria') =>
  User.fromPartial({
    userId: id,
    username,
    name: 'Maria Example',
    city: 'Bucharest',
    timezone: 'Europe/Bucharest',
    lat: CANARY.lat,
    lng: CANARY.lng,
    radius: 500,
    gender: CANARY.gender,
    pronouns: 'she/her',
    age: 31,
    occupation: 'Architect',
    joined: new Date('2022-05-01T00:00:00Z'),
    lastActive: T0,
    numReferences: 12,
    hostingStatus: HostingStatus.HOSTING_STATUS_CAN_HOST,
    meetupStatus: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
    aboutMe: 'I love hiking and cooking.',
    aboutPlace: CANARY.home,
    houseRules: 'No shoes inside.',
    maxGuests: 2,
    hasPets: true,
    sleepingArrangement: SleepingArrangement.SLEEPING_ARRANGEMENT_PRIVATE,
    smokingAllowed: SmokingLocation.SMOKING_LOCATION_OUTSIDE,
    avatarUrl: CANARY.avatar,
    avatarThumbnailUrl: CANARY.avatar,
    friends: User_FriendshipStatus.FRIENDS,
    hasStrongVerification: true,
    languageAbilities: [{ code: 'eng', fluency: LanguageAbility_Fluency.FLUENCY_FLUENT }],
    responseRate: {
      $case: 'most',
      most: { responseTimeP33: { seconds: '3600' }, responseTimeP66: { seconds: '7200' } },
    },
  });

export const liteUser = (id = FRIEND, username = 'maria') =>
  LiteUser.fromPartial({
    userId: id,
    username,
    name: 'Maria Example',
    city: 'Bucharest',
    age: 31,
    lat: CANARY.lat,
    lng: CANARY.lng,
    avatarUrl: CANARY.avatar,
    hasStrongVerification: true,
  });

export const account = () =>
  GetAccountInfoRes.fromPartial({
    username: 'alex',
    email: CANARY.email,
    displayPhone: CANARY.phone,
    phoneVerified: true,
    profileComplete: true,
    myHomeComplete: true,
    timezone: 'Europe/Bucharest',
    uiLanguagePreference: 'en',
    isSuperuser: true,
    birthdateVerificationStatus: BirthdateVerificationStatus.BIRTHDATE_VERIFICATION_STATUS_VERIFIED,
    profilePublicVisibility: ProfilePublicVisibility.PROFILE_PUBLIC_VISIBILITY_LIMITED,
  });

export const searchUser = (id = FRIEND) =>
  SearchUser.fromPartial({
    userId: id,
    username: 'maria',
    name: 'Maria Example',
    city: 'Bucharest',
    lat: CANARY.lat,
    lng: CANARY.lng,
    gender: CANARY.gender,
    avatarUrl: CANARY.avatar,
    profileSnippet: 'I love hiking',
    numReferences: 12,
    lastActive: T0,
    hostingStatus: HostingStatus.HOSTING_STATUS_MAYBE,
    meetupStatus: MeetupStatus.MEETUP_STATUS_WANTS_TO_MEETUP,
    responseRate: { $case: 'low', low: {} },
  });

export const message = (id = '500', text = CANARY.message) =>
  Message.fromPartial({
    messageId: id,
    authorUserId: FRIEND,
    time: T0,
    content: { $case: 'text', text: { text } },
  });

export const hostRequest = (id = BIG_ID) =>
  HostRequest.fromPartial({
    hostRequestId: id,
    hostUserId: ME,
    surferUserId: FRIEND,
    status: HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED,
    created: T0,
    responseDeadline: T1,
    fromDate: '2027-02-01',
    toDate: '2027-02-04',
    timezone: 'Europe/Bucharest',
    hostingCity: 'Bucharest',
    hostingLat: CANARY.lat,
    hostingLng: CANARY.lng,
    latestMessage: message(),
    unseenMessageCount: 1,
  });

export const groupChat = (id = '700') =>
  GroupChat.fromPartial({
    groupChatId: id,
    title: 'Weekend trip',
    memberUserIds: [ME, FRIEND],
    created: T0,
    latestMessage: message(),
    muteInfo: { muted: true },
    unseenMessageCount: 2,
  });

export const notification = (topic = 'event', action = 'reminder', body = 'Starts soon') =>
  Notification.fromPartial({
    notificationId: '900',
    created: T0,
    topic,
    action,
    key: 'internal-key',
    title: 'Reminder',
    body,
    icon: CANARY.avatar,
    url: 'https://couchers.org/event/300/meetup',
  });

export const notifications = () => [
  notification(),
  notification('chat', 'message', CANARY.message),
  notification('host_request', 'message', CANARY.message),
  { ...notification('phone_number', 'verify', CANARY.security), title: CANARY.security },
  { ...notification('future_topic', 'thing', CANARY.security), title: CANARY.security },
];

export const reference = () =>
  Reference.fromPartial({
    referenceId: '400',
    fromUserId: ME,
    toUserId: FRIEND,
    referenceType: ReferenceType.REFERENCE_TYPE_SURFED,
    text: 'Wonderful host.',
    writtenTime: T0,
    hostRequestId: BIG_ID,
  });

export const event = (id = '300') =>
  Event.fromPartial({
    eventId: id,
    title: 'Board games night',
    slug: 'board-games-night',
    content: 'Bring a game.',
    photoUrl: CANARY.avatar,
    location: { address: 'Central Park Cafe', lat: 45.1, lng: 25.2 },
    created: T0,
    lastEdited: T0,
    creatorUserId: FRIEND,
    startTime: T0,
    endTime: T1,
    timezone: 'Europe/Bucharest',
    attendanceState: AttendanceState.ATTENDANCE_STATE_GOING,
    goingCount: 8,
    organizerCount: 1,
    subscriberCount: 10,
    owner: { $case: 'ownerCommunityId', ownerCommunityId: '20' },
    recurrence: {
      rule: {
        $case: 'weekly',
        weekly: { dayOfWeek: DayOfWeek.DAY_OF_WEEK_SUNDAY, weeklyInterval: 1 },
      },
      endsOnDate: '2027-06-01',
    },
  });

export const trip = () =>
  PublicTrip.fromPartial({
    tripId: '600',
    user: user(),
    communityId: '20',
    communityName: 'Bucharest',
    fromDate: '2027-03-01',
    toDate: '2027-03-05',
    timezone: 'Europe/Bucharest',
    description: 'Visiting for a conference.',
    status: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
    created: T0,
    offersCount: 2,
  });

export const community = () =>
  Community.fromPartial({
    communityId: '20',
    name: 'Bucharest',
    slug: 'bucharest',
    description: 'Capital of Romania.',
    nodeType: NodeType.NODE_TYPE_LOCALITY,
    parents: [
      Parent.fromPartial({
        parent: { $case: 'community', community: { communityId: '10', name: 'Romania' } },
      }),
      Parent.fromPartial({ parent: { $case: 'group', group: { groupId: '11', name: 'Ignored' } } }),
    ],
    member: true,
    memberCount: 1500,
    smallCommunityFeaturesEnabled: true,
    timezone: 'Europe/Bucharest',
    mainPage: { content: 'long page' },
  });

/** One valid invocation per tool. */
export const SAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  couchers_ping: {},
  couchers_get_account_info: {},
  couchers_get_user: { user: 'maria' },
  couchers_get_lite_users: { users: [FRIEND, 'nobody'] },
  couchers_list_friends: { hydrate: true },
  couchers_list_friend_requests: {},
  couchers_search_users: { query: 'hiking' },
  couchers_list_references: { to_user_id: FRIEND },
  couchers_list_pending_references: {},
  couchers_list_host_requests: {},
  couchers_get_host_request: { host_request_id: BIG_ID },
  couchers_list_stays: { role: 'hosting' },
  couchers_get_response_rate: { user_id: FRIEND },
  couchers_list_message_threads: {},
  couchers_list_notifications: {},
  couchers_get_host_request_messages: { host_request_id: BIG_ID },
  couchers_get_chat_messages: { group_chat_id: '700' },
  couchers_search_messages: { query: 'hello' },
  couchers_search_events: { query: 'games' },
  couchers_get_event: { event_id: '300' },
  couchers_list_public_trips: { community_id: '20' },
  couchers_list_communities: {},
};
