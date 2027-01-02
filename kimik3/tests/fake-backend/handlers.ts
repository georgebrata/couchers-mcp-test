import { GetAccountInfoRes } from '../../src/gen/account.js';
import {
  FriendRequest,
  GetLiteUsersRes,
  ListFriendRequestsRes,
  ListFriendsRes,
  PingRes,
  User,
} from '../../src/gen/api.js';
import { GetBlockedUsersRes } from '../../src/gen/blocking.js';
import { ListUserCommunitiesRes, SearchCommunitiesRes } from '../../src/gen/communities.js';
import {
  GetGroupChatMessagesRes,
  ListMessageThreadsRes,
  SearchMessagesRes,
} from '../../src/gen/conversations.js';
import { Event } from '../../src/gen/events.js';
import { Message } from '../../src/gen/messages.js';
import { ListNotificationsRes } from '../../src/gen/notifications.js';
import { ListPublicTripsRes } from '../../src/gen/public_trips.js';
import { ListPendingReferencesToWriteRes, ListReferencesRes } from '../../src/gen/references.js';
import {
  GetHostRequestMessagesRes,
  GetResponseRateRes,
  HostRequest,
  ListHostRequestsRes,
  ListStaysRes,
} from '../../src/gen/requests.js';
import { EventSearchRes, UserSearchV2Res } from '../../src/gen/search.js';
import { CANARY, IDS, USERS } from '../fixtures/data.js';

export class FakeRpcError extends Error {
  readonly code: number;
  readonly details: string;

  constructor(code: number, details: string) {
    super(details);
    this.code = code;
    this.details = details;
  }
}

export type Handler = (req: never) => Promise<unknown>;
export type Handlers = Map<string, Handler>;

const NOT_FOUND = 5;

const friendUser = User.fromPartial({
  userId: USERS.friend.userId,
  username: USERS.friend.username,
  name: USERS.friend.name,
  city: USERS.friend.city,
  hostingStatus: 2,
  meetupStatus: 3,
  verification: 1,
  numReferences: 7,
  age: 31,
  aboutMe: `Hi, I am ${CANARY} and I host often.`,
  aboutPlace: 'A small flat near the river.',
  languageAbilities: [{ code: 'eng', fluency: 3 }],
  friends: 0,
});

const sampleHostRequest = HostRequest.fromPartial({
  hostRequestId: IDS.hostRequest,
  surferUserId: USERS.friend.userId,
  hostUserId: USERS.self.userId,
  status: 0, // PENDING
  fromDate: '2027-02-10',
  toDate: '2027-02-14',
  timezone: 'Europe/Lisbon',
  hostingCity: 'Lisbon',
  unseenMessageCount: 2,
  latestMessage: {
    messageId: '77',
    authorUserId: USERS.friend.userId,
    content: { $case: 'text', text: { text: `Hello from ${CANARY}` } },
  },
});

const sampleMessage = Message.fromPartial({
  messageId: '77',
  authorUserId: USERS.friend.userId,
  content: { $case: 'text', text: { text: `Hello from ${CANARY}` } },
});

/** Default fixture-backed handlers for every method the fake backend serves. */
export function defaultHandlers(): Handlers {
  const map: Handlers = new Map<string, Handler>();

  map.set('/org.couchers.api.core.API/Ping', async () =>
    PingRes.fromPartial({
      user: { ...USERS.self, verification: 1, numReferences: 3, friends: 3 },
      unseenMessageCount: 2,
      unseenSentHostRequestCount: 1,
      unseenReceivedHostRequestCount: 1,
      pendingFriendRequestCount: 1,
      unseenNotificationCount: 4,
    }),
  );

  map.set('/org.couchers.api.account.Account/GetAccountInfo', async () =>
    GetAccountInfoRes.fromPartial({
      username: USERS.self.username,
      email: 'tester@example.org',
      profileComplete: true,
      myHomeComplete: true,
      displayPhone: '+351 900 000 000',
      phoneVerified: true,
      timezone: 'Europe/Lisbon',
      hasStrongVerification: true,
      doNotEmail: false,
      uiLanguagePreference: 'en',
    }),
  );

  map.set('/org.couchers.api.core.API/GetUser', async (req: { user: string }) => {
    if (req.user !== 'friendo' && req.user !== USERS.friend.userId) {
      throw new FakeRpcError(NOT_FOUND, 'user not found');
    }
    return friendUser;
  });

  map.set('/org.couchers.api.core.API/GetLiteUsers', async (req: { users: string[] }) =>
    GetLiteUsersRes.fromPartial({
      responses: req.users.map((q) =>
        q === 'friendo' || q === USERS.friend.userId
          ? {
              query: q,
              resp: {
                $case: 'user',
                user: {
                  userId: USERS.friend.userId,
                  username: USERS.friend.username,
                  name: USERS.friend.name,
                  city: USERS.friend.city,
                  age: 31,
                  hasStrongVerification: true,
                },
              },
            }
          : q === USERS.self.userId || q === USERS.self.username
            ? {
                query: q,
                resp: {
                  $case: 'user',
                  user: {
                    userId: USERS.self.userId,
                    username: USERS.self.username,
                    name: USERS.self.name,
                    city: USERS.self.city,
                    age: 29,
                  },
                },
              }
            : { query: q, resp: { $case: 'notFound', notFound: true } },
      ),
    } as never),
  );

  map.set('/org.couchers.api.core.API/ListFriends', async () =>
    ListFriendsRes.fromPartial({ userIds: [USERS.friend.userId] }),
  );

  map.set('/org.couchers.api.core.API/ListFriendRequests', async () =>
    ListFriendRequestsRes.fromPartial({
      sent: [],
      received: [
        FriendRequest.fromPartial({
          friendRequestId: IDS.friendRequest,
          userId: USERS.friend.userId,
          sent: false,
          state: 0,
        }),
      ],
    }),
  );

  map.set('/org.couchers.api.requests.Requests/ListHostRequests', async () =>
    ListHostRequestsRes.fromPartial({
      hostRequests: [sampleHostRequest],
      noMore: true,
      nextPageToken: '',
    }),
  );

  map.set(
    '/org.couchers.api.requests.Requests/GetHostRequest',
    async (req: { hostRequestId: string }) => {
      if (req.hostRequestId !== IDS.hostRequest) throw new FakeRpcError(NOT_FOUND, 'not found');
      return sampleHostRequest;
    },
  );

  map.set('/org.couchers.api.requests.Requests/GetHostRequestMessages', async () =>
    GetHostRequestMessagesRes.fromPartial({
      messages: [sampleMessage],
      lastMessageId: '77',
      noMore: true,
    }),
  );

  map.set('/org.couchers.api.requests.Requests/ListStays', async () =>
    ListStaysRes.fromPartial({ hostRequests: [sampleHostRequest], nextPageToken: '' }),
  );

  map.set('/org.couchers.api.requests.Requests/GetResponseRate', async () =>
    GetResponseRateRes.fromPartial({
      responseRate: { $case: 'almostAll', almostAll: {} },
    }),
  );

  map.set('/org.couchers.api.conversations.Conversations/ListMessageThreads', async () =>
    ListMessageThreadsRes.fromPartial({
      threads: [
        { thread: { $case: 'hostRequest', hostRequest: sampleHostRequest } },
        {
          thread: {
            $case: 'groupChat',
            groupChat: {
              groupChatId: IDS.groupChat,
              title: 'Lisbon surfers',
              memberUserIds: [USERS.self.userId, USERS.friend.userId],
              adminUserIds: [USERS.self.userId],
              isDm: false,
              unseenMessageCount: 1,
              latestMessage: sampleMessage,
            },
          },
        },
      ],
      nextPageToken: '',
    } as never),
  );

  map.set('/org.couchers.api.conversations.Conversations/GetGroupChatMessages', async () =>
    GetGroupChatMessagesRes.fromPartial({
      messages: [sampleMessage],
      lastMessageId: '77',
      noMore: true,
    }),
  );

  map.set('/org.couchers.api.conversations.Conversations/SearchMessages', async () =>
    SearchMessagesRes.fromPartial({
      results: [{ groupChatId: IDS.groupChat, message: sampleMessage }],
      lastMessageId: '77',
      noMore: true,
    }),
  );

  map.set('/org.couchers.api.search.Search/UserSearchV2', async () =>
    UserSearchV2Res.fromPartial({
      results: [
        {
          userId: USERS.friend.userId,
          username: USERS.friend.username,
          name: USERS.friend.name,
          city: USERS.friend.city,
          age: 31,
          hostingStatus: 2,
          meetupStatus: 3,
          numReferences: 7,
          hasStrongVerification: true,
          profileSnippet: `Host in Porto, says ${CANARY}`,
        },
      ],
      nextPageToken: '',
      totalItems: 1,
    }),
  );

  map.set('/org.couchers.api.search.Search/EventSearch', async () =>
    EventSearchRes.fromPartial({
      events: [
        {
          eventId: IDS.event,
          title: 'Weekly meetup',
          slug: 'weekly-meetup',
          content: `Meet us, bring snacks (${CANARY})`,
          timezone: 'Europe/Lisbon',
          creatorUserId: USERS.friend.userId,
          attendanceState: 2,
          goingCount: 12,
          location: { address: 'Central square', lat: 38.7, lng: -9.1 },
          owner: { $case: 'ownerCommunityId', ownerCommunityId: IDS.community },
        },
      ],
      nextPageToken: '',
      totalItems: 1,
    }),
  );

  map.set('/org.couchers.api.events.Events/GetEvent', async (req: { eventId: string }) => {
    if (req.eventId !== IDS.event) throw new FakeRpcError(NOT_FOUND, 'not found');
    return Event.fromPartial({
      eventId: IDS.event,
      title: 'Weekly meetup',
      slug: 'weekly-meetup',
      content: `Meet us, bring snacks (${CANARY})`,
      timezone: 'Europe/Lisbon',
      creatorUserId: USERS.friend.userId,
      attendanceState: 2,
      goingCount: 12,
      location: { address: 'Central square', lat: 38.7, lng: -9.1 },
      owner: { $case: 'ownerCommunityId', ownerCommunityId: IDS.community },
    });
  });

  map.set('/org.couchers.api.references.References/ListReferences', async () =>
    ListReferencesRes.fromPartial({
      references: [
        {
          referenceId: IDS.reference,
          fromUserId: USERS.friend.userId,
          toUserId: USERS.self.userId,
          referenceType: 2,
          text: `Great host, says ${CANARY}`,
          hostRequestId: IDS.hostRequest,
        },
      ],
      nextPageToken: '',
    }),
  );

  map.set('/org.couchers.api.references.References/ListPendingReferencesToWrite', async () =>
    ListPendingReferencesToWriteRes.fromPartial({
      pendingReferences: [{ hostRequestId: IDS.hostRequest, referenceType: 1 }],
    }),
  );

  map.set('/org.couchers.api.public_trips.PublicTrips/ListPublicTrips', async () =>
    ListPublicTripsRes.fromPartial({
      publicTrips: [
        {
          tripId: IDS.trip,
          user: { userId: USERS.friend.userId, username: USERS.friend.username },
          communityId: IDS.community,
          communityName: 'Lisbon',
          fromDate: '2027-03-01',
          toDate: '2027-03-05',
          timezone: 'Europe/Lisbon',
          description: `Coming to town, ${CANARY}`,
          status: 1,
        },
      ],
      nextPageToken: '',
    }),
  );

  map.set('/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser', async () =>
    ListPublicTripsRes.fromPartial({
      publicTrips: [
        {
          tripId: IDS.trip,
          communityId: IDS.community,
          fromDate: '2027-03-01',
          toDate: '2027-03-05',
          timezone: 'Europe/Lisbon',
          description: `Coming to town, ${CANARY}`,
          status: 1,
        },
      ],
      nextPageToken: '',
    }),
  );

  map.set('/org.couchers.api.communities.Communities/ListUserCommunities', async () =>
    ListUserCommunitiesRes.fromPartial({
      communities: [
        {
          communityId: IDS.community,
          name: 'Lisbon',
          slug: 'lisbon',
          description: 'Lisbon community',
          memberCount: 1200,
          member: true,
        },
      ],
      nextPageToken: '',
    }),
  );

  map.set('/org.couchers.api.communities.Communities/SearchCommunities', async () =>
    SearchCommunitiesRes.fromPartial({
      communities: [
        {
          communityId: IDS.community,
          name: 'Lisbon',
          slug: 'lisbon',
          description: 'Lisbon community',
          memberCount: 1200,
        },
      ],
    }),
  );

  map.set('/org.couchers.notifications.Notifications/ListNotifications', async () =>
    ListNotificationsRes.fromPartial({
      notifications: [
        {
          notificationId: IDS.notification,
          topic: 'host_request',
          action: 'create',
          title: 'New host request',
          body: `${CANARY} wants to stay`,
          url: 'https://couchers.org/messages',
          isSeen: false,
        },
      ],
      nextPageToken: '',
    }),
  );

  map.set('/org.couchers.blocking.Blocking/GetBlockedUsers', async () =>
    GetBlockedUsersRes.fromPartial({ blockedUsers: [] }),
  );

  return map;
}

export function dispatch(handlers: Handlers, path: string): Handler | undefined {
  return handlers.get(path);
}
