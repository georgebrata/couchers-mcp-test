import { AccountService } from '../gen/account.js';
import { APIService, GetLiteUsersReq, GetUserReq, PingReq } from '../gen/api.js';
import {
  CommunitiesService,
  ListUserCommunitiesReq,
  SearchCommunitiesReq,
} from '../gen/communities.js';
import {
  ConversationsService,
  GetGroupChatMessagesReq,
  ListMessageThreadsReq,
  SearchMessagesReq,
} from '../gen/conversations.js';
import { EventsService, GetEventReq } from '../gen/events.js';
import { Empty } from '../gen/google/protobuf/empty.js';
import { ListNotificationsReq, NotificationsService } from '../gen/notifications.js';
import {
  ListPublicTripsByUserReq,
  ListPublicTripsReq,
  PublicTripsService,
} from '../gen/public_trips.js';
import { ListReferencesReq, ReferencesService } from '../gen/references.js';
import {
  GetHostRequestMessagesReq,
  GetHostRequestReq,
  GetResponseRateReq,
  ListHostRequestsReq,
  ListStaysReq,
  RequestsService,
} from '../gen/requests.js';
import { EventSearchReq, SearchService, UserSearchReq } from '../gen/search.js';
import type { AllowedMethod } from '../security/allowlist.js';

export interface UnaryDefinition<Req, Res> {
  readonly path: string;
  readonly requestStream: false;
  readonly responseStream: false;
  requestSerialize(value: Req): Buffer;
  requestDeserialize(value: Buffer): Req;
  responseSerialize(value: Res): Buffer;
  responseDeserialize(value: Buffer): Res;
}

export interface MethodSpec<Req, Res> {
  readonly def: UnaryDefinition<Req, Res>;
  create(partial: Partial<Req>): Req;
}

const spec = <Req, Res>(
  def: UnaryDefinition<Req, Res>,
  codec: { fromPartial(object: never): Req },
): MethodSpec<Req, Res> => ({
  def,
  create: (partial) => codec.fromPartial(partial as never),
});

/** The only generated service methods reachable from application code. */
export const METHODS = {
  '/org.couchers.api.core.API/Ping': spec(APIService.ping, PingReq),
  '/org.couchers.api.account.Account/GetAccountInfo': spec(AccountService.getAccountInfo, Empty),
  '/org.couchers.api.core.API/GetUser': spec(APIService.getUser, GetUserReq),
  '/org.couchers.api.core.API/GetLiteUsers': spec(APIService.getLiteUsers, GetLiteUsersReq),
  '/org.couchers.api.core.API/ListFriends': spec(APIService.listFriends, Empty),
  '/org.couchers.api.core.API/ListFriendRequests': spec(APIService.listFriendRequests, Empty),
  '/org.couchers.api.requests.Requests/ListHostRequests': spec(
    RequestsService.listHostRequests,
    ListHostRequestsReq,
  ),
  '/org.couchers.api.requests.Requests/GetHostRequest': spec(
    RequestsService.getHostRequest,
    GetHostRequestReq,
  ),
  '/org.couchers.api.requests.Requests/GetHostRequestMessages': spec(
    RequestsService.getHostRequestMessages,
    GetHostRequestMessagesReq,
  ),
  '/org.couchers.api.requests.Requests/ListStays': spec(RequestsService.listStays, ListStaysReq),
  '/org.couchers.api.requests.Requests/GetResponseRate': spec(
    RequestsService.getResponseRate,
    GetResponseRateReq,
  ),
  '/org.couchers.api.conversations.Conversations/ListMessageThreads': spec(
    ConversationsService.listMessageThreads,
    ListMessageThreadsReq,
  ),
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages': spec(
    ConversationsService.getGroupChatMessages,
    GetGroupChatMessagesReq,
  ),
  '/org.couchers.api.conversations.Conversations/SearchMessages': spec(
    ConversationsService.searchMessages,
    SearchMessagesReq,
  ),
  '/org.couchers.api.search.Search/UserSearchV2': spec(SearchService.userSearchV2, UserSearchReq),
  '/org.couchers.api.search.Search/EventSearch': spec(SearchService.eventSearch, EventSearchReq),
  '/org.couchers.api.events.Events/GetEvent': spec(EventsService.getEvent, GetEventReq),
  '/org.couchers.api.references.References/ListReferences': spec(
    ReferencesService.listReferences,
    ListReferencesReq,
  ),
  '/org.couchers.api.references.References/ListPendingReferencesToWrite': spec(
    ReferencesService.listPendingReferencesToWrite,
    Empty,
  ),
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips': spec(
    PublicTripsService.listPublicTrips,
    ListPublicTripsReq,
  ),
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser': spec(
    PublicTripsService.listPublicTripsByUser,
    ListPublicTripsByUserReq,
  ),
  '/org.couchers.api.communities.Communities/ListUserCommunities': spec(
    CommunitiesService.listUserCommunities,
    ListUserCommunitiesReq,
  ),
  '/org.couchers.api.communities.Communities/SearchCommunities': spec(
    CommunitiesService.searchCommunities,
    SearchCommunitiesReq,
  ),
  '/org.couchers.notifications.Notifications/ListNotifications': spec(
    NotificationsService.listNotifications,
    ListNotificationsReq,
  ),
} satisfies Record<AllowedMethod, { def: { path: string } }>;

export type RequestOf<M extends AllowedMethod> = ReturnType<(typeof METHODS)[M]['create']>;
export type ResponseOf<M extends AllowedMethod> = ReturnType<
  (typeof METHODS)[M]['def']['responseDeserialize']
>;

export function methodSpec<M extends AllowedMethod>(
  method: M,
): MethodSpec<RequestOf<M>, ResponseOf<M>> {
  return METHODS[method] as unknown as MethodSpec<RequestOf<M>, ResponseOf<M>>;
}
