import { afterEach, describe, expect, it } from 'vitest';
import { setRuntimeForTests } from '../../src/runtime.js';
import { baseConfig, installRuntime, succeed } from '../helpers/runtime.js';
import { callTool, listTools } from '../helpers/mcp.js';
import { HostingStatus, MeetupStatus } from '../../src/gen/api.js';
import { HostRequestStatus } from '../../src/gen/messages.js';
import { PublicTripStatus } from '../../src/gen/public_trips.js';
import { ReferenceType } from '../../src/gen/references.js';

afterEach(() => {
  setRuntimeForTests(undefined);
});

const hostRequest = {
  hostRequestId: '11',
  surferUserId: '1',
  hostUserId: '2',
  status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
  fromDate: '2027-01-02',
  toDate: '2027-01-04',
  timezone: 'Europe/Berlin',
  lastSeenMessageId: '0',
  hostingCity: 'Berlin',
  hostingLat: 1,
  hostingLng: 2,
  hostingRadius: 3,
  needHostRequestFeedback: false,
  isArchived: false,
  unseenMessageCount: 0,
};

function installAll(enableMessages = false): void {
  installRuntime(
    {
      api: {
        ping: succeed({
          user: { username: 'ada' },
          unseenMessageCount: 1,
          unseenSentHostRequestCount: 0,
          unseenReceivedHostRequestCount: 0,
          pendingFriendRequestCount: 0,
          unseenNotificationCount: 0,
          unseenHostingHostRequestCount: 0,
          unseenSurfingHostRequestCount: 0,
          unseenPublicTripOfferCount: 0,
        }),
        getUser: succeed({
          userId: '1',
          username: 'ada',
          name: 'Ada',
          city: 'Berlin',
          timezone: 'Europe/Berlin',
          aboutMe: 'hello',
          aboutPlace: 'home',
          languageAbilities: [],
          hostingStatus: HostingStatus.HOSTING_STATUS_CAN_HOST,
          meetupStatus: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
        }),
        getLiteUsers: succeed({
          responses: [{ query: '1', user: { userId: '1', username: 'ada', name: 'Ada', city: 'Berlin', age: 30 } }],
        }),
        listFriends: succeed({ userIds: ['1'] }),
        listFriendRequests: succeed({ sent: [], received: [] }),
      },
      account: {
        getAccountInfo: succeed({
          username: 'ada',
          email: 'ada@example.com',
          profileComplete: true,
          myHomeComplete: true,
          displayPhone: '123',
          phoneVerified: true,
          timezone: 'Europe/Berlin',
        }),
      },
      search: {
        userSearchV2: succeed({
          results: [
            {
              userId: '1',
              username: 'ada',
              name: 'Ada',
              city: 'Berlin',
              profileSnippet: 'hi',
              numReferences: 2,
              hostingStatus: HostingStatus.HOSTING_STATUS_CAN_HOST,
              meetupStatus: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
              lat: 1,
              lng: 2,
            },
          ],
          nextPageToken: '',
          totalItems: 1,
        }),
        eventSearch: succeed({
          events: [
            {
              eventId: '5',
              title: 'Meetup',
              slug: 'meetup',
              content: 'come',
              timezone: 'Europe/Berlin',
              goingCount: 1,
              organizerCount: 1,
              creatorUserId: '1',
              isCancelled: false,
              attendanceState: 0,
            },
          ],
          nextPageToken: '',
          totalItems: 1,
        }),
      },
      references: {
        listReferences: succeed({
          references: [
            {
              referenceId: '7',
              fromUserId: '1',
              toUserId: '2',
              referenceType: ReferenceType.REFERENCE_TYPE_FRIEND,
              text: 'nice',
              hostRequestId: '0',
            },
          ],
          nextPageToken: '',
        }),
        listPendingReferencesToWrite: succeed({ pendingReferences: [] }),
      },
      requests: {
        listHostRequests: succeed({ hostRequests: [hostRequest], noMore: true, nextPageToken: '' }),
        getHostRequest: succeed(hostRequest),
        listStays: succeed({ hostRequests: [hostRequest], nextPageToken: '' }),
        getResponseRate: succeed({ almostAll: {} }),
        getHostRequestMessages: succeed({
          messages: [{ messageId: '1', authorUserId: '1', text: { text: 'hi' } }],
          lastMessageId: '1',
          noMore: true,
        }),
      },
      conversations: {
        listMessageThreads: succeed({
          threads: [{ hostRequest }],
          nextPageToken: '',
        }),
        getGroupChatMessages: succeed({
          messages: [{ messageId: '2', authorUserId: '1', text: { text: 'yo' } }],
          lastMessageId: '2',
          noMore: true,
        }),
        searchMessages: succeed({
          results: [{ groupChatId: '3', message: { messageId: '2', authorUserId: '1', text: { text: 'yo' } } }],
          lastMessageId: '2',
          noMore: true,
        }),
      },
      notifications: {
        listNotifications: succeed({
          notifications: [
            {
              notificationId: '1',
              topic: 'chat',
              action: 'message',
              title: 'New',
              body: 'Hello',
              isSeen: false,
            },
          ],
          nextPageToken: '',
        }),
      },
      events: {
        getEvent: succeed({
          eventId: '5',
          title: 'Meetup',
          slug: 'meetup',
          content: 'come',
          timezone: 'Europe/Berlin',
          goingCount: 1,
          organizerCount: 1,
          creatorUserId: '1',
          isCancelled: false,
          attendanceState: 0,
          location: { address: 'Street 1', lat: 1, lng: 2 },
        }),
      },
      publicTrips: {
        listPublicTrips: succeed({
          publicTrips: [
            {
              tripId: '8',
              communityId: '4',
              fromDate: '2027-02-01',
              toDate: '2027-02-02',
              timezone: 'Europe/Berlin',
              description: 'trip',
              status: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
              communitySlug: 'berlin',
              communityName: 'Berlin',
              sameGenderOnly: false,
              viewerHostRequestId: '0',
              user: { userId: '1', username: 'ada', name: 'Ada', city: 'Berlin', age: 30 },
            },
          ],
          nextPageToken: '',
        }),
        listPublicTripsByUser: succeed({ publicTrips: [], nextPageToken: '' }),
      },
      communities: {
        listUserCommunities: succeed({
          communities: [
            {
              communityId: '4',
              name: 'Berlin',
              slug: 'berlin',
              description: 'city',
              member: true,
              memberCount: 10,
              timezone: 'Europe/Berlin',
              nodeType: 5,
            },
          ],
          nextPageToken: '',
        }),
        searchCommunities: succeed({
          communities: [
            {
              communityId: '4',
              name: 'Berlin',
              slug: 'berlin',
              description: 'city',
              member: true,
              memberCount: 10,
              timezone: 'Europe/Berlin',
              nodeType: 5,
            },
          ],
        }),
      },
    },
    baseConfig({ enableMessages }),
  );
}

describe('tool handlers', () => {
  it('lists default tools without message tools', async () => {
    installAll(false);
    const names = await listTools();
    expect(names).toContain('couchers_ping');
    expect(names).not.toContain('couchers_get_chat_messages');
    expect(names).toHaveLength(19);
  });

  it('invokes every default read tool', async () => {
    installAll(false);
    const calls: Array<[string, Record<string, unknown>]> = [
      ['couchers_ping', {}],
      ['couchers_get_account_info', { include_contact: true }],
      ['couchers_get_user', { user: 'ada', include_home: true }],
      ['couchers_get_lite_users', { users: ['1'] }],
      ['couchers_list_friends', { hydrate: true }],
      ['couchers_list_friend_requests', {}],
      ['couchers_search_users', { query: 'berlin', page_size: 10 }],
      ['couchers_list_references', { from_user_id: '1' }],
      ['couchers_list_pending_references', {}],
      ['couchers_list_host_requests', { number: 10 }],
      ['couchers_get_host_request', { host_request_id: '11' }],
      ['couchers_list_stays', { role: 'hosting' }],
      ['couchers_get_response_rate', { user_id: '1' }],
      ['couchers_list_message_threads', {}],
      ['couchers_list_notifications', {}],
      ['couchers_search_events', { query: 'meetup' }],
      ['couchers_get_event', { event_id: '5', include_address: true }],
      ['couchers_list_public_trips', { community_id: '4' }],
      ['couchers_list_communities', { user_id: '1' }],
    ];
    for (const [name, args] of calls) {
      const result = await callTool(name, args);
      expect(result.isError, name).not.toBe(true);
    }
  });

  it('invokes message tools and community search when enabled', async () => {
    installAll(true);
    expect(await listTools()).toHaveLength(22);
    expect((await callTool('couchers_get_host_request_messages', { host_request_id: '11' })).isError).not.toBe(true);
    expect((await callTool('couchers_get_chat_messages', { group_chat_id: '3' })).isError).not.toBe(true);
    expect((await callTool('couchers_search_messages', { query: 'yo' })).isError).not.toBe(true);
    expect((await callTool('couchers_list_communities', { query: 'berlin' })).isError).not.toBe(true);
    expect((await callTool('couchers_list_public_trips', { user_id: '1' })).isError).not.toBe(true);
  });

  it('returns validation errors for bad trip arguments', async () => {
    installAll(false);
    const result = await callTool('couchers_list_public_trips', {});
    expect(result.isError).toBe(true);
  });
});
