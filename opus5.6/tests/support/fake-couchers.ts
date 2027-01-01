import {
  Server,
  ServerCredentials,
  status as GrpcStatus,
  type ServerUnaryCall,
  type ServiceError,
  type UntypedServiceImplementation,
  type handleUnaryCall,
} from '@grpc/grpc-js';
import { AccountService } from '../../src/gen/account.js';
import { APIService, User } from '../../src/gen/api.js';
import { BlockingService } from '../../src/gen/blocking.js';
import { CommunitiesService } from '../../src/gen/communities.js';
import { ConversationsService } from '../../src/gen/conversations.js';
import { EventsService } from '../../src/gen/events.js';
import { NotificationsService } from '../../src/gen/notifications.js';
import { PublicTripsService } from '../../src/gen/public_trips.js';
import { ReferencesService } from '../../src/gen/references.js';
import { RequestsService } from '../../src/gen/requests.js';
import { SearchService } from '../../src/gen/search.js';
import {
  ALLOWED_METHODS_V1,
  ALLOWED_METHODS_V1_NO_MESSAGES,
} from '../../src/security/allowlist.js';

export const FAKE_KEYS = {
  scoped24: 'a'.repeat(64),
  scoped21: 'b'.repeat(64),
  unrestricted: 'c'.repeat(64),
  expired: 'd'.repeat(64),
  jailed: 'e'.repeat(64),
} as const;

export interface FakeCouchers {
  readonly target: string;
  readonly calls: string[];
  failNext: Map<string, { code: number; details: string; times: number }>;
  close(): Promise<void>;
}

interface KeyRecord {
  readonly allowed: ReadonlySet<string> | undefined;
  readonly jailed: boolean;
  readonly expired: boolean;
}

const keys = new Map<string, KeyRecord>([
  [FAKE_KEYS.scoped24, { allowed: new Set(ALLOWED_METHODS_V1), jailed: false, expired: false }],
  [
    FAKE_KEYS.scoped21,
    { allowed: new Set(ALLOWED_METHODS_V1_NO_MESSAGES), jailed: false, expired: false },
  ],
  [FAKE_KEYS.unrestricted, { allowed: undefined, jailed: false, expired: false }],
  [FAKE_KEYS.expired, { allowed: new Set(ALLOWED_METHODS_V1), jailed: false, expired: true }],
  [FAKE_KEYS.jailed, { allowed: undefined, jailed: true, expired: false }],
]);

const sampleUser = User.fromPartial({
  userId: '42',
  username: 'ada',
  name: 'Ada',
  city: 'Berlin',
  aboutMe: 'Hello from Ada',
  lat: 52.52,
  lng: 13.4,
});

const authorize = (
  call: ServerUnaryCall<unknown, unknown>,
  method: string,
): ServiceError | undefined => {
  const header = call.metadata.get('authorization')[0];
  const token = typeof header === 'string' ? header.replace(/^Bearer\s+/i, '') : '';
  const record = keys.get(token);
  if (record === undefined || record.expired) {
    return Object.assign(new Error('Unauthorized'), {
      code: GrpcStatus.UNAUTHENTICATED,
      details: 'Unauthorized',
      metadata: call.metadata,
    });
  }
  if (record.allowed !== undefined && !record.allowed.has(method)) {
    return Object.assign(new Error('Permission denied'), {
      code: GrpcStatus.PERMISSION_DENIED,
      details: 'Permission denied',
      metadata: call.metadata,
    });
  }
  if (record.jailed) {
    return Object.assign(new Error('Permission denied'), {
      code: GrpcStatus.UNAUTHENTICATED,
      details: 'Permission denied',
      metadata: call.metadata,
    });
  }
  return undefined;
};

export const startFakeCouchers = async (tls?: {
  readonly key: Buffer;
  readonly cert: Buffer;
}): Promise<FakeCouchers> => {
  const server = new Server();
  const calls: string[] = [];
  const failNext = new Map<string, { code: number; details: string; times: number }>();

  const wrap =
    <Req, Res>(method: string, respond: (request: Req) => Res): handleUnaryCall<Req, Res> =>
    (call, callback) => {
      calls.push(method);
      const authError = authorize(call, method);
      if (authError) {
        callback(authError);
        return;
      }
      const injected = failNext.get(method);
      if (injected !== undefined && injected.times > 0) {
        injected.times -= 1;
        callback(
          Object.assign(new Error(injected.details), {
            code: injected.code,
            details: injected.details,
            metadata: call.metadata,
          }),
        );
        return;
      }
      callback(null, respond(call.request));
    };

  const api: UntypedServiceImplementation = {
    ping: wrap('/org.couchers.api.core.API/Ping', () => ({
      user: sampleUser,
      unseenMessageCount: 1,
      unseenSentHostRequestCount: 0,
      unseenReceivedHostRequestCount: 0,
      pendingFriendRequestCount: 0,
      unseenNotificationCount: 2,
      unseenHostingHostRequestCount: 0,
      unseenSurfingHostRequestCount: 0,
      unseenPublicTripOfferCount: 0,
    })),
    getUser: wrap('/org.couchers.api.core.API/GetUser', () => sampleUser),
    getLiteUsers: wrap('/org.couchers.api.core.API/GetLiteUsers', () => ({
      responses: [
        {
          query: '42',
          resp: {
            $case: 'user',
            value: {
              userId: '42',
              isGhost: false,
              username: 'ada',
              name: 'Ada',
              city: 'Berlin',
              age: 30,
              avatarUrl: '',
              avatarThumbnailUrl: '',
              lat: 52.52,
              lng: 13.4,
              radius: 1000,
              hasStrongVerification: true,
            },
          },
        },
        { query: 'missing', resp: { $case: 'notFound', value: true } },
      ],
    })),
    listFriends: wrap('/org.couchers.api.core.API/ListFriends', () => ({ userIds: ['42'] })),
    listFriendRequests: wrap('/org.couchers.api.core.API/ListFriendRequests', () => ({
      sent: [{ friendRequestId: '1', userId: '7', state: 'PENDING', sent: true }],
      received: [{ friendRequestId: '2', userId: '8', state: 'PENDING', sent: false }],
    })),
  };

  server.addService(APIService, api);
  server.addService(AccountService, {
    getAccountInfo: wrap('/org.couchers.api.account.Account/GetAccountInfo', () => ({
      username: 'ada',
      email: 'ada@example.test',
      profileComplete: true,
      myHomeComplete: true,
      displayPhone: '+49 000',
      phoneVerified: true,
      timezone: 'Europe/Berlin',
      hasDonated: false,
      hasStrongVerification: true,
      birthdateVerificationStatus: 'BIRTHDATE_VERIFICATION_STATUS_VERIFIED',
      genderVerificationStatus: 'GENDER_VERIFICATION_STATUS_VERIFIED',
      doNotEmail: false,
      isSuperuser: false,
      uiLanguagePreference: 'en',
      profilePublicVisibility: 'PROFILE_PUBLIC_VISIBILITY_PUBLIC',
      isVolunteer: false,
      shouldShowDonationBanner: false,
      hasOptedInToBetaFeatures: false,
      hostPool: 'HOST_POOL_UNSPECIFIED',
      hasNewbieHostingHistory: false,
    })),
  });
  server.addService(BlockingService, {
    getBlockedUsers: wrap('/org.couchers.blocking.Blocking/GetBlockedUsers', () => ({
      blockedUsers: [],
    })),
  });
  server.addService(RequestsService, {
    listHostRequests: wrap('/org.couchers.api.requests.Requests/ListHostRequests', () => ({
      hostRequests: [
        {
          hostRequestId: '9',
          surferUserId: '42',
          hostUserId: '7',
          status: 'HOST_REQUEST_STATUS_PENDING',
          created: '2027-01-01T00:00:00Z',
          fromDate: '2027-02-01',
          toDate: '2027-02-03',
          timezone: 'Europe/Berlin',
          lastSeenMessageId: '0',
          hostingCity: 'Berlin',
          hostingLat: 52.52,
          hostingLng: 13.4,
          hostingRadius: 1000,
          needHostRequestFeedback: false,
          isArchived: false,
          publicTripId: '4',
          unseenMessageCount: 1,
          latestMessage: {
            messageId: '4',
            authorUserId: '42',
            content: { $case: 'text', value: { text: 'hello request' } },
          },
        },
      ],
      noMore: false,
      nextPageToken: 'next-hr',
    })),
    getHostRequest: wrap('/org.couchers.api.requests.Requests/GetHostRequest', () => ({
      hostRequestId: '9',
      surferUserId: '42',
      hostUserId: '7',
      status: 'HOST_REQUEST_STATUS_PENDING',
      created: '2027-01-01T00:00:00Z',
      responseDeadline: '2027-01-03T00:00:00Z',
      fromDate: '2027-02-01',
      toDate: '2027-02-03',
      timezone: 'Europe/Berlin',
      lastSeenMessageId: '0',
      hostingCity: 'Berlin',
      hostingLat: 52.52,
      hostingLng: 13.4,
      hostingRadius: 1000,
      needHostRequestFeedback: false,
      isArchived: false,
      publicTripId: '4',
      unseenMessageCount: 0,
      latestMessage: {
        messageId: '4',
        authorUserId: '42',
        time: '2027-01-01T00:00:00Z',
        content: { $case: 'text', value: { text: 'hello request' } },
      },
    })),
    getHostRequestMessages: wrap(
      '/org.couchers.api.requests.Requests/GetHostRequestMessages',
      () => ({
        messages: [
          {
            messageId: '4',
            authorUserId: '42',
            content: { $case: 'text', value: { text: 'hello request' } },
          },
        ],
        lastMessageId: '4',
        noMore: false,
      }),
    ),
    listStays: wrap('/org.couchers.api.requests.Requests/ListStays', () => ({
      hostRequests: [
        {
          hostRequestId: '11',
          surferUserId: '42',
          hostUserId: '7',
          status: 'HOST_REQUEST_STATUS_ACCEPTED',
          fromDate: '2027-02-01',
          toDate: '2027-02-03',
          timezone: 'Europe/Berlin',
          lastSeenMessageId: '0',
          hostingCity: 'Berlin',
          hostingLat: 52.52,
          hostingLng: 13.4,
          hostingRadius: 1000,
          needHostRequestFeedback: false,
          isArchived: false,
          unseenMessageCount: 0,
        },
      ],
      nextPageToken: 'next-stay',
    })),
    getResponseRate: wrap(
      '/org.couchers.api.requests.Requests/GetResponseRate',
      (request: { userId?: string }) => {
        if (request.userId === '2') {
          return {
            responseRate: {
              $case: 'most',
              value: {
                responseTimeP33: { seconds: '10', nanos: 0 },
                responseTimeP66: { seconds: '20', nanos: 0 },
              },
            },
          };
        }
        if (request.userId === '3') {
          return {
            responseRate: {
              $case: 'some',
              value: {
                responseTimeP33: { seconds: '0', nanos: 0 },
                responseTimeP66: { seconds: '0', nanos: 0 },
              },
            },
          };
        }
        return { responseRate: { $case: 'insufficientData', value: {} } };
      },
    ),
  });
  server.addService(ConversationsService, {
    listMessageThreads: wrap(
      '/org.couchers.api.conversations.Conversations/ListMessageThreads',
      () => ({
        threads: [
          {
            thread: {
              $case: 'groupChat',
              value: {
                groupChatId: '3',
                title: 'Berlin chat',
                memberUserIds: ['42'],
                adminUserIds: ['42'],
                onlyAdminsInvite: false,
                isDm: false,
                unseenMessageCount: 1,
                lastSeenMessageId: '0',
                canMessage: true,
                isArchived: false,
                latestMessage: {
                  messageId: '8',
                  authorUserId: '42',
                  content: { $case: 'text', value: { text: 'hello chat' } },
                },
              },
            },
          },
          {
            thread: {
              $case: 'groupChat',
              value: {
                groupChatId: '4',
                title: 'Quiet chat',
                memberUserIds: ['42'],
                adminUserIds: ['42'],
                onlyAdminsInvite: false,
                isDm: true,
                unseenMessageCount: 0,
                lastSeenMessageId: '0',
                canMessage: true,
                isArchived: false,
              },
            },
          },
          {
            thread: {
              $case: 'hostRequest',
              value: {
                hostRequestId: '9',
                surferUserId: '42',
                hostUserId: '7',
                status: 'HOST_REQUEST_STATUS_PENDING',
                fromDate: '2027-02-01',
                toDate: '2027-02-03',
                timezone: 'Europe/Berlin',
                lastSeenMessageId: '0',
                hostingCity: 'Berlin',
                hostingLat: 52.52,
                hostingLng: 13.4,
                hostingRadius: 1000,
                needHostRequestFeedback: false,
                isArchived: false,
                unseenMessageCount: 1,
                latestMessage: {
                  messageId: '4',
                  authorUserId: '42',
                  content: { $case: 'text', value: { text: 'hello request' } },
                },
              },
            },
          },
          {
            thread: {
              $case: 'hostRequest',
              value: {
                hostRequestId: '10',
                surferUserId: '42',
                hostUserId: '7',
                status: 'HOST_REQUEST_STATUS_PENDING',
                fromDate: '2027-02-01',
                toDate: '2027-02-03',
                timezone: 'Europe/Berlin',
                lastSeenMessageId: '0',
                hostingCity: 'Berlin',
                hostingLat: 52.52,
                hostingLng: 13.4,
                hostingRadius: 1000,
                needHostRequestFeedback: false,
                isArchived: false,
                unseenMessageCount: 0,
              },
            },
          },
        ],
        nextPageToken: 'next-thread',
      }),
    ),
    getGroupChatMessages: wrap(
      '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
      () => ({
        messages: [
          {
            messageId: '5',
            authorUserId: '42',
            content: { $case: 'text', value: { text: 'hello chat' } },
          },
        ],
        lastMessageId: '5',
        noMore: false,
      }),
    ),
    searchMessages: wrap('/org.couchers.api.conversations.Conversations/SearchMessages', () => ({
      results: [
        {
          groupChatId: '3',
          message: {
            messageId: '5',
            authorUserId: '42',
            content: { $case: 'text', value: { text: 'hello chat' } },
          },
        },
        { groupChatId: '4' },
      ],
      lastMessageId: '5',
      noMore: false,
    })),
  });
  server.addService(SearchService, {
    userSearchV2: wrap('/org.couchers.api.search.Search/UserSearchV2', () => ({
      results: [
        {
          userId: '42',
          username: 'ada',
          name: 'Ada',
          city: 'Berlin',
          profileSnippet: 'Hello from Ada',
          numReferences: 2,
          hostingStatus: 'HOSTING_STATUS_CAN_HOST',
          meetupStatus: 'MEETUP_STATUS_WANTS_TO_MEETUP',
          hasStrongVerification: true,
          hasCompletedProfile: true,
          hasCompletedMyHome: true,
          lat: 0,
          lng: 0,
          gender: '',
          age: 30,
          avatarUrl: '',
          avatarThumbnailUrl: '',
        },
      ],
      nextPageToken: 'next-user',
      totalItems: 1,
      totalUnfilteredItems: 1,
      bfcSearchId: '',
    })),
    eventSearch: wrap('/org.couchers.api.search.Search/EventSearch', () => ({
      events: [
        {
          eventId: '3',
          isNext: true,
          isCancelled: false,
          isDeleted: false,
          title: 'Meetup',
          slug: 'meetup',
          content: 'Bring snacks',
          photoUrl: '',
          photoKey: '',
          timezone: 'Europe/Berlin',
          startTime: '2027-02-01T18:00:00Z',
          endTime: '2027-02-01T20:00:00Z',
          attendanceState: 'ATTENDANCE_STATE_NOT_GOING',
          organizer: false,
          subscriber: false,
          goingCount: 1,
          organizerCount: 1,
          subscriberCount: 1,
          creatorUserId: '42',
          canEdit: false,
          canModerate: false,
          communityInviteRequested: false,
        },
      ],
      nextPageToken: 'next-event',
      totalItems: 1,
    })),
  });
  server.addService(EventsService, {
    getEvent: wrap('/org.couchers.api.events.Events/GetEvent', () => ({
      eventId: '3',
      isNext: true,
      isCancelled: false,
      isDeleted: false,
      title: 'Meetup',
      slug: 'meetup',
      content: 'Bring snacks',
      photoUrl: '',
      photoKey: '',
      timezone: 'Europe/Berlin',
      startTime: '2027-02-01T18:00:00Z',
      endTime: '2027-02-01T20:00:00Z',
      attendanceState: 'ATTENDANCE_STATE_NOT_GOING',
      organizer: false,
      subscriber: false,
      goingCount: 1,
      organizerCount: 1,
      subscriberCount: 1,
      creatorUserId: '42',
      canEdit: false,
      canModerate: false,
      communityInviteRequested: false,
      location: { address: 'Somewhere', lat: 52.52, lng: 13.4, radius: 100 },
    })),
  });
  server.addService(ReferencesService, {
    listReferences: wrap('/org.couchers.api.references.References/ListReferences', () => ({
      references: [
        {
          referenceId: '1',
          fromUserId: '42',
          toUserId: '7',
          referenceType: 'REFERENCE_TYPE_FRIEND',
          text: 'Great host',
          writtenTime: '2027-01-01T00:00:00Z',
          hostRequestId: '0',
        },
        {
          referenceId: '2',
          fromUserId: '7',
          toUserId: '42',
          referenceType: 'REFERENCE_TYPE_FRIEND',
          text: 'Kind guest',
          hostRequestId: '0',
        },
      ],
      nextPageToken: 'next-ref',
    })),
    listPendingReferencesToWrite: wrap(
      '/org.couchers.api.references.References/ListPendingReferencesToWrite',
      () => ({
        pendingReferences: [
          {
            hostRequestId: '9',
            referenceType: 'REFERENCE_TYPE_SURFED',
            timeExpires: '2027-03-01T00:00:00Z',
          },
          { hostRequestId: '10', referenceType: 'REFERENCE_TYPE_HOSTED' },
        ],
      }),
    ),
  });
  server.addService(PublicTripsService, {
    listPublicTrips: wrap('/org.couchers.api.public_trips.PublicTrips/ListPublicTrips', () => ({
      publicTrips: [
        {
          tripId: '2',
          user: sampleUser,
          communityId: '1',
          fromDate: '2027-01-01',
          toDate: '2027-01-02',
          timezone: 'UTC',
          description: 'trip',
          status: 'PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST',
          communitySlug: 'berlin',
          sameGenderOnly: false,
          communityName: 'Berlin',
          viewerHostRequestId: '0',
        },
      ],
      nextPageToken: 'next-trip',
    })),
    listPublicTripsByUser: wrap(
      '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
      () => ({
        publicTrips: [
          {
            tripId: '3',
            communityId: '1',
            fromDate: '2027-01-01',
            toDate: '2027-01-02',
            timezone: 'UTC',
            description: 'trip',
            status: 'PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST',
            communitySlug: 'berlin',
            sameGenderOnly: false,
            communityName: 'Berlin',
            viewerHostRequestId: '0',
          },
        ],
        nextPageToken: '',
      }),
    ),
  });
  server.addService(CommunitiesService, {
    listUserCommunities: wrap(
      '/org.couchers.api.communities.Communities/ListUserCommunities',
      () => ({
        communities: [
          {
            communityId: '1',
            name: 'Berlin',
            slug: 'berlin',
            description: 'hi',
            parents: [],
            member: true,
            admin: false,
            memberCount: 1,
            adminCount: 1,
            nearbyUserCount: 1,
            canModerate: false,
            smallCommunityFeaturesEnabled: true,
            nodeType: 'NODE_TYPE_SUBLOCALITY',
            timezone: 'Europe/Berlin',
          },
        ],
        nextPageToken: 'next-community',
      }),
    ),
    searchCommunities: wrap('/org.couchers.api.communities.Communities/SearchCommunities', () => ({
      communities: [
        {
          communityId: '1',
          name: 'Berlin',
          slug: 'berlin',
          description: 'hi',
          parents: [],
          member: true,
          admin: false,
          memberCount: 1,
          adminCount: 1,
          nearbyUserCount: 1,
          canModerate: false,
          smallCommunityFeaturesEnabled: true,
          nodeType: 'NODE_TYPE_SUBLOCALITY',
          timezone: 'Europe/Berlin',
        },
      ],
    })),
  });
  server.addService(NotificationsService, {
    listNotifications: wrap('/org.couchers.notifications.Notifications/ListNotifications', () => ({
      notifications: [
        {
          notificationId: '1',
          created: '2027-01-01T00:00:00Z',
          topic: 'chat:message',
          action: 'create',
          key: '1',
          title: 'New message',
          body: 'SECRET_MESSAGE_BODY',
          icon: '',
          url: '',
          isSeen: false,
        },
        {
          notificationId: '2',
          topic: 'account:email_change',
          action: 'create',
          key: '2',
          title: 'Email changed',
          body: 'secret-email',
          icon: '',
          url: '',
          isSeen: true,
        },
        {
          notificationId: '3',
          topic: 'friend:request',
          action: 'create',
          key: '3',
          title: 'Friend request',
          body: 'hello',
          icon: '',
          url: '',
          isSeen: false,
        },
      ],
      nextPageToken: 'next-note',
    })),
  });

  const port = await new Promise<number>((resolve, reject) => {
    const credentials =
      tls === undefined
        ? ServerCredentials.createInsecure()
        : ServerCredentials.createSsl(null, [{ private_key: tls.key, cert_chain: tls.cert }]);
    server.bindAsync('127.0.0.1:0', credentials, (error, bound) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(bound);
    });
  });

  return {
    target: `127.0.0.1:${port}`,
    calls,
    failNext,
    close: () =>
      new Promise((resolve, reject) => {
        server.tryShutdown((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      }),
  };
};
