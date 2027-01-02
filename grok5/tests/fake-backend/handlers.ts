import { ReferenceType } from '../../src/gen/references.js';
import { METHODS, methodSpec, type RequestOf, type ResponseOf } from '../../src/grpc/methods.js';
import type { AllowedMethod } from '../../src/security/allowlist.js';
import * as f from '../fixtures/data.js';

export type Handlers = {
  [M in AllowedMethod]: (
    req: RequestOf<M>,
  ) => Partial<ResponseOf<M>> | Promise<Partial<ResponseOf<M>>>;
};

export class FakeRpcError extends Error {
  constructor(
    readonly code: number,
    readonly details = 'fake error',
  ) {
    super(details);
  }
}

const next = (token: string | undefined) => (token ? '' : 'upstream-page-2');
const cursorPage = (last: string) =>
  last === '0' ? { lastMessageId: '499', noMore: false } : { lastMessageId: '400', noMore: true };

export function defaultHandlers(): Handlers {
  return {
    '/org.couchers.api.core.API/Ping': () => ({
      user: f.user(f.ME, 'alex'),
      unseenMessageCount: 3,
      unseenNotificationCount: 2,
      pendingFriendRequestCount: 1,
    }),
    '/org.couchers.api.account.Account/GetAccountInfo': () => f.account(),
    '/org.couchers.api.core.API/GetUser': ({ user }) => {
      if (user === 'nobody') throw new FakeRpcError(5, "Couldn't find that user");
      return f.user();
    },
    '/org.couchers.api.core.API/GetLiteUsers': ({ users }) => ({
      responses: users.map((query) =>
        query === 'nobody'
          ? { query, resp: { $case: 'notFound' as const, notFound: true } }
          : { query, resp: { $case: 'user' as const, user: f.liteUser() } },
      ),
    }),
    '/org.couchers.api.core.API/ListFriends': () => ({
      userIds: Array.from({ length: 12 }, (_, i) => String(1002 + i)),
    }),
    '/org.couchers.api.core.API/ListFriendRequests': () => ({
      sent: [{ friendRequestId: '1', state: 0, userId: '2001', sent: true }],
      received: [{ friendRequestId: '2', state: 0, userId: '2002', sent: false }],
    }),
    '/org.couchers.api.requests.Requests/ListHostRequests': (r) => ({
      hostRequests: [f.hostRequest()],
      nextPageToken: next(r.pageToken),
      noMore: Boolean(r.pageToken),
    }),
    '/org.couchers.api.requests.Requests/GetHostRequest': (r) => f.hostRequest(r.hostRequestId),
    '/org.couchers.api.requests.Requests/GetHostRequestMessages': (r) => ({
      messages: [f.message()],
      ...cursorPage(r.lastMessageId),
    }),
    '/org.couchers.api.requests.Requests/ListStays': (r) => ({
      hostRequests: [f.hostRequest()],
      nextPageToken: next(r.pageToken),
    }),
    '/org.couchers.api.requests.Requests/GetResponseRate': () => ({
      responseRate: f.user().responseRate,
    }),
    '/org.couchers.api.conversations.Conversations/ListMessageThreads': (r) => ({
      threads: [
        { thread: { $case: 'groupChat', groupChat: f.groupChat() } },
        { thread: { $case: 'hostRequest', hostRequest: f.hostRequest() } },
      ],
      nextPageToken: next(r.pageToken),
    }),
    '/org.couchers.api.conversations.Conversations/GetGroupChatMessages': (r) => ({
      messages: [f.message()],
      ...cursorPage(r.lastMessageId),
    }),
    '/org.couchers.api.conversations.Conversations/SearchMessages': (r) => ({
      results: [{ groupChatId: '700', message: f.message() }],
      ...cursorPage(r.lastMessageId),
    }),
    '/org.couchers.api.search.Search/UserSearchV2': () => ({
      results: [f.searchUser()],
      nextPageToken: 'endless',
      totalItems: 500,
      bfcSearchId: 'internal-search-id',
    }),
    '/org.couchers.api.search.Search/EventSearch': (r) => ({
      events: [f.event()],
      nextPageToken: next(r.pagination ? 'x' : ''),
      totalItems: 2,
    }),
    '/org.couchers.api.events.Events/GetEvent': (r) => f.event(r.eventId),
    '/org.couchers.api.references.References/ListReferences': (r) => ({
      references: [f.reference()],
      nextPageToken: next(r.pageToken),
    }),
    '/org.couchers.api.references.References/ListPendingReferencesToWrite': () => ({
      pendingReferences: [
        {
          hostRequestId: f.BIG_ID,
          referenceType: ReferenceType.REFERENCE_TYPE_HOSTED,
          timeExpires: f.T1,
        },
      ],
    }),
    '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips': (r) => ({
      publicTrips: [f.trip()],
      nextPageToken: next(r.pageToken),
    }),
    '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser': (r) => ({
      publicTrips: [f.trip()],
      nextPageToken: next(r.pageToken),
    }),
    '/org.couchers.api.communities.Communities/ListUserCommunities': (r) => ({
      communities: [f.community()],
      nextPageToken: next(r.pageToken),
    }),
    '/org.couchers.api.communities.Communities/SearchCommunities': () => ({
      communities: [f.community()],
    }),
    '/org.couchers.notifications.Notifications/ListNotifications': (r) => ({
      notifications: f.notifications(),
      nextPageToken: next(r.pageToken),
    }),
  };
}

/** Runs a handler and round-trips the result through protobuf so defaults are filled in. */
export async function dispatch(handlers: Handlers, method: string, request: unknown) {
  const spec = methodSpec(method as AllowedMethod);
  const handler = handlers[method as AllowedMethod] as (r: unknown) => unknown;
  const partial = (await handler(request)) as object;
  const empty = spec.def.responseDeserialize(Buffer.alloc(0));
  return spec.def.responseDeserialize(
    spec.def.responseSerialize({ ...empty, ...partial }),
  ) as unknown;
}

export const FAKE_METHODS = Object.keys(METHODS) as AllowedMethod[];
