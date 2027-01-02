import type { ToolGateway } from '../../src/tools/registry.js';

export const fakeGateway: ToolGateway = {
  async call(method) {
    switch (method) {
      case '/org.couchers.api.core.API/Ping':
        return {
          user: { userId: '9001', username: 'riverfox', name: 'Ari Example', city: 'Cluj-Napoca' },
          unseenMessageCount: 2,
          unseenSentHostRequestCount: 1,
          unseenReceivedHostRequestCount: 0,
          pendingFriendRequestCount: 0,
          unseenNotificationCount: 3,
        };
      case '/org.couchers.api.account.Account/GetAccountInfo':
        return {
          username: 'riverfox',
          profileComplete: true,
          myHomeComplete: false,
          timezone: 'Europe/Bucharest',
          email: 'ari@example.invalid',
          displayPhone: '',
        };
      case '/org.couchers.api.core.API/GetUser':
        return {
          userId: '9002',
          username: 'trailfriend',
          name: 'Noah Example',
          city: 'Brașov',
          aboutMe: 'I enjoy quiet hikes and local food.',
          home: {
            sleepingArrangement: 'shared_room',
            smokingLocation: 'outside',
            houseRules: 'Quiet after 22:00.',
          },
        };
      case '/org.couchers.api.core.API/GetLiteUsers':
        return {
          responses: [
            {
              query: '9002',
              resp: {
                $case: 'user',
                user: {
                  userId: '9002',
                  username: 'trailfriend',
                  name: 'Noah Example',
                  city: 'Brașov',
                },
              },
            },
          ],
        };
      case '/org.couchers.api.core.API/ListFriends':
        return { userIds: ['9002'], nextPageToken: '' };
      case '/org.couchers.api.core.API/ListFriendRequests':
        return { sent: [{ friendRequestId: '6001', userId: '9003', state: 0 }], received: [] };
      case '/org.couchers.api.requests.Requests/ListHostRequests':
        return {
          hostRequests: [{ hostRequestId: '7001', status: 'pending', hostingCity: 'Iași' }],
          nextPageToken: '',
        };
      case '/org.couchers.api.requests.Requests/GetHostRequest':
        return { hostRequestId: '7001', status: 'pending', hostingCity: 'Iași' };
      case '/org.couchers.api.requests.Requests/ListStays':
        return {
          hostRequests: [
            {
              hostRequestId: '7002',
              hostUserId: '9002',
              fromDate: '2027-02-01',
              toDate: '2027-02-03',
            },
          ],
          nextPageToken: '',
        };
      case '/org.couchers.api.requests.Requests/GetResponseRate':
        return {
          userId: '9002',
          responseRate: {
            $case: 'most',
            most: {
              responseTimeP33: { seconds: '3600', nanos: 0 },
              responseTimeP66: { seconds: '7200', nanos: 0 },
            },
          },
        };
      case '/org.couchers.api.conversations.Conversations/ListMessageThreads':
        return {
          threads: [
            {
              thread: {
                $case: 'groupChat',
                groupChat: {
                  groupChatId: '7010',
                  title: 'Weekend walks',
                  isDm: false,
                  unseenMessageCount: 1,
                  isArchived: false,
                },
              },
            },
            {
              thread: {
                $case: 'hostRequest',
                hostRequest: {
                  hostRequestId: '7001',
                  status: 'pending',
                  fromDate: '2027-02-01',
                  toDate: '2027-02-03',
                },
              },
            },
            { thread: undefined },
          ],
          nextPageToken: '',
        };
      case '/org.couchers.notifications.Notifications/ListNotifications':
        return {
          notifications: [
            {
              notificationId: '3001',
              title: 'A new friend request',
              body: 'This body is intentionally omitted.',
              isSeen: false,
            },
          ],
          nextPageToken: '',
        };
      case '/org.couchers.api.search.Search/UserSearchV2':
        return {
          results: [
            {
              result: {
                $case: 'user',
                user: {
                  userId: '9002',
                  username: 'trailfriend',
                  name: 'Noah Example',
                  city: 'Brașov',
                },
              },
            },
          ],
          nextPageToken: '',
        };
      case '/org.couchers.api.search.Search/EventSearch':
        return {
          events: [
            {
              eventId: '8001',
              title: 'Sunday nature walk',
              content: 'A relaxed walk by the river.',
              timezone: 'Europe/Bucharest',
            },
          ],
          nextPageToken: '',
          totalItems: 1,
        };
      case '/org.couchers.api.events.Events/GetEvent':
        return {
          eventId: '8001',
          title: 'Sunday nature walk',
          content: 'A relaxed walk by the river.',
        };
      case '/org.couchers.api.references.References/ListReferences':
        return {
          references: [
            {
              referenceId: '5001',
              fromUserId: '9002',
              toUserId: '9001',
              referenceType: 1,
              text: 'A thoughtful and kind host.',
            },
          ],
          nextPageToken: '',
        };
      case '/org.couchers.api.references.References/ListPendingReferencesToWrite':
        return {
          pendingReferences: [
            { hostRequestId: '7003', userId: '9004', fromDate: '2027-01-01', toDate: '2027-01-02' },
          ],
        };
      case '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips':
      case '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser':
        return {
          publicTrips: [
            {
              tripId: '4001',
              communityId: '11',
              fromDate: '2027-03-01',
              toDate: '2027-03-08',
              description: 'Exploring the foothills.',
            },
          ],
          nextPageToken: '',
        };
      case '/org.couchers.api.communities.Communities/ListUserCommunities':
      case '/org.couchers.api.communities.Communities/SearchCommunities':
        return {
          communities: [
            {
              communityId: '11',
              name: 'Cluj-Napoca',
              slug: 'cluj-napoca',
              member: true,
              memberCount: 230,
              description: 'Local community.',
            },
          ],
          nextPageToken: '',
        };
      case '/org.couchers.api.requests.Requests/GetHostRequestMessages':
      case '/org.couchers.api.conversations.Conversations/GetGroupChatMessages':
        return {
          messages: [
            {
              messageId: '1001',
              authorUserId: '9002',
              time: new Date('2027-01-01T10:00:00Z'),
              content: { $case: 'text', text: { text: 'See you soon.' } },
            },
          ],
          lastMessageId: '',
          noMore: true,
        };
      case '/org.couchers.api.conversations.Conversations/SearchMessages':
        return {
          results: [
            {
              groupChatId: '7010',
              message: {
                messageId: '1001',
                authorUserId: '9002',
                content: { $case: 'text', text: { text: 'See you soon.' } },
              },
            },
          ],
          lastMessageId: '',
          noMore: true,
        };
      default:
        throw new Error('Fake backend received a method outside its fixture table');
    }
  },
};
