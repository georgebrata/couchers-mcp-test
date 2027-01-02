/**
 * Fixture data for the fake Couchers backend. The CANARY string lets tests
 * assert that member-authored content flows through the untrusted-data
 * envelope without ever hitting logs.
 */
export const CANARY = 'Zx9-Maria-Qwerty-Canary-7f3';

export const USERS = {
  self: {
    userId: '1001',
    username: 'tester',
    name: CANARY,
    city: 'Lisbon',
    hostingStatus: 2, // CAN_HOST
    meetupStatus: 3, // OPEN_TO_MEETUP
  },
  friend: {
    userId: '1002',
    username: 'friendo',
    name: 'Friendly Person',
    city: 'Porto',
  },
};

export const IDS = {
  hostRequest: '5001',
  groupChat: '6001',
  event: '7001',
  community: '8001',
  trip: '9001',
  reference: '3001',
  notification: '4001',
  friendRequest: '2001',
};

/** Minimal valid arguments for every tool, used by surface-wide e2e checks. */
export const SAMPLE_ARGS: Record<string, Record<string, unknown>> = {
  couchers_ping: {},
  couchers_get_account_info: {},
  couchers_get_user: { user: 'friendo' },
  couchers_get_lite_users: { users: ['friendo', '1001'] },
  couchers_list_friends: {},
  couchers_list_friend_requests: {},
  couchers_search_users: { query: 'lisbon' },
  couchers_list_references: { to_user_id: '1001' },
  couchers_list_pending_references: {},
  couchers_list_host_requests: {},
  couchers_get_host_request: { host_request_id: IDS.hostRequest },
  couchers_list_stays: {},
  couchers_get_response_rate: { user_id: '1002' },
  couchers_list_message_threads: {},
  couchers_list_notifications: {},
  couchers_get_host_request_messages: { host_request_id: IDS.hostRequest },
  couchers_get_chat_messages: { group_chat_id: IDS.groupChat },
  couchers_search_messages: { query: 'hello' },
  couchers_search_events: { query: 'meetup' },
  couchers_get_event: { event_id: IDS.event },
  couchers_list_public_trips: { community_id: IDS.community },
  couchers_list_communities: { query: 'lisbon' },
};
