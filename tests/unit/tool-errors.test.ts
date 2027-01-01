import { afterEach, describe, expect, it } from 'vitest';
import { setRuntimeForTests } from '../../src/runtime.js';
import { baseConfig, fail, installRuntime, succeed } from '../helpers/runtime.js';
import { callTool } from '../helpers/mcp.js';

afterEach(() => {
  setRuntimeForTests(undefined);
});

describe('tool error branches', () => {
  it('covers remaining handler failures and optional flags', async () => {
    installRuntime(
      {
        api: {
          ping: fail({ code: 16, details: 'expired' }),
          getUser: fail({ code: 7, details: 'scope' }),
          getLiteUsers: succeed({ responses: [] }),
          listFriends: succeed({ userIds: ['1', '2'] }),
          listFriendRequests: fail({ code: 8, details: 'slow down' }),
        },
        account: { getAccountInfo: succeed({ username: 'ada', timezone: 'UTC', email: 'a@b.c', displayPhone: '' }) },
        search: {
          userSearchV2: fail({ code: 3, details: 'bad' }),
          eventSearch: fail({ code: 14, details: 'timeout' }),
        },
        references: {
          listReferences: succeed({ references: [], nextPageToken: '' }),
          listPendingReferencesToWrite: fail({ code: 5, details: 'missing' }),
        },
        requests: {
          listHostRequests: fail({ code: 16, details: 'jailed' }),
          getHostRequest: fail({ code: 5 }),
          listStays: fail({ code: 3 }),
          getResponseRate: fail({ code: 7 }),
        },
        conversations: { listMessageThreads: fail({ code: 14 }) },
        notifications: { listNotifications: fail({ code: 8 }) },
        events: { getEvent: fail({ code: 5 }) },
        publicTrips: {
          listPublicTrips: fail({ code: 5 }),
          listPublicTripsByUser: succeed({ publicTrips: [], nextPageToken: '' }),
        },
        communities: {
          listUserCommunities: fail({ code: 5 }),
          searchCommunities: succeed({ communities: [] }),
        },
      },
      baseConfig(),
    );

    expect((await callTool('couchers_ping', {})).isError).toBe(true);
    expect((await callTool('couchers_get_user', { user: 'ada' })).isError).toBe(true);
    expect((await callTool('couchers_get_lite_users', { users: ['1'] })).isError).not.toBe(true);
    expect((await callTool('couchers_list_friends', { hydrate: false })).isError).not.toBe(true);
    expect((await callTool('couchers_list_friend_requests', {})).isError).toBe(true);
    expect((await callTool('couchers_get_account_info', {})).isError).not.toBe(true);
    expect((await callTool('couchers_search_users', {})).isError).toBe(true);
    expect((await callTool('couchers_list_references', {})).isError).toBe(true);
    expect((await callTool('couchers_list_pending_references', {})).isError).toBe(true);
    expect((await callTool('couchers_list_host_requests', {})).isError).toBe(true);
    expect((await callTool('couchers_get_host_request', { host_request_id: '1' })).isError).toBe(true);
    expect((await callTool('couchers_list_stays', { role: 'surfing' })).isError).toBe(true);
    expect((await callTool('couchers_get_response_rate', { user_id: '1' })).isError).toBe(true);
    expect((await callTool('couchers_list_message_threads', {})).isError).toBe(true);
    expect((await callTool('couchers_list_notifications', {})).isError).toBe(true);
    expect((await callTool('couchers_search_events', {})).isError).toBe(true);
    expect((await callTool('couchers_get_event', { event_id: '1' })).isError).toBe(true);
    expect((await callTool('couchers_list_public_trips', { community_id: '1' })).isError).toBe(true);
    expect((await callTool('couchers_list_communities', {})).isError).toBe(true);
  });
});
