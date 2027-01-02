import { describe, expect, it } from 'vitest';
import { status } from '@grpc/grpc-js';
import { ALLOWED_METHODS, METHODS_WITH_MESSAGE_BODIES } from '../../src/security/allowlist.js';
import { ALL_TOOLS, executeTool, selectTools, type ToolGateway } from '../../src/tools/registry.js';
import { fakeGateway } from '../fake-backend/gateway.js';
import { RpcError } from '../../src/grpc/errors.js';

const argumentsByTool: Record<string, Record<string, unknown>> = {
  couchers_ping: {},
  couchers_get_account_info: {},
  couchers_get_user: { user: '9002' },
  couchers_get_lite_users: { users: ['9002'] },
  couchers_list_friends: {},
  couchers_list_friend_requests: {},
  couchers_search_users: { query: 'hiking' },
  couchers_list_references: { from_user_id: '9002' },
  couchers_list_pending_references: {},
  couchers_list_host_requests: {},
  couchers_get_host_request: { host_request_id: '7001' },
  couchers_list_stays: { role: 'surfing' },
  couchers_get_response_rate: { user_id: '9002' },
  couchers_list_message_threads: {},
  couchers_list_notifications: {},
  couchers_get_host_request_messages: { host_request_id: '7001' },
  couchers_get_chat_messages: { group_chat_id: '7010' },
  couchers_search_messages: { query: 'hello' },
  couchers_search_events: { query: 'walk' },
  couchers_get_event: { event_id: '8001' },
  couchers_list_public_trips: { selector: { type: 'user', user_id: '9002' } },
  couchers_list_communities: { selector: { type: 'mine' } },
};

function findTool(name: string) {
  const tool = ALL_TOOLS.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`Missing tool fixture: ${name}`);
  return tool;
}

describe('tool registry and projections', () => {
  it('declares 22 unique tools and an exact 24-method RPC union', () => {
    expect(ALL_TOOLS).toHaveLength(22);
    expect(new Set(ALL_TOOLS.map((tool) => tool.name)).size).toBe(22);
    expect(new Set(ALL_TOOLS.flatMap((tool) => tool.methods))).toEqual(ALLOWED_METHODS);
    expect(
      new Set(ALL_TOOLS.filter((tool) => tool.requiresMessages).flatMap((tool) => tool.methods)),
    ).toEqual(new Set(METHODS_WITH_MESSAGE_BODIES));
  });

  it('does not register message tools until the operator opts in', () => {
    const defaults = selectTools({ toolsets: ['profiles'], enableMessages: false });
    expect(defaults).toHaveLength(9);
    expect(defaults.some((tool) => tool.requiresMessages)).toBe(false);
    const inbox = selectTools({ toolsets: ['inbox'], enableMessages: false });
    expect(inbox.map((tool) => tool.name)).not.toContain('couchers_get_chat_messages');
    expect(selectTools({ toolsets: ['inbox'], enableMessages: true })).toHaveLength(9);
  });

  it('validates every tool input and exercises all fake-backend mappings', async () => {
    for (const tool of ALL_TOOLS) {
      const result = await executeTool(tool, fakeGateway, argumentsByTool[tool.name]);
      expect(result, tool.name).not.toHaveProperty('error');
    }
  });

  it('omits contact details by default and marks returned profile text as untrusted', async () => {
    const account = await executeTool(findTool('couchers_get_account_info'), fakeGateway, {});
    expect(JSON.stringify(account)).not.toContain('ari@example.invalid');
    const profile = await executeTool(findTool('couchers_get_user'), fakeGateway, { user: '9002' });
    expect(profile._security).toMatchObject({ untrusted_content: true });
    const expandedAccount = await executeTool(findTool('couchers_get_account_info'), fakeGateway, {
      include_contact: true,
    });
    expect(JSON.stringify(expandedAccount)).toContain('ari@example.invalid');
    const home = await executeTool(findTool('couchers_get_user'), fakeGateway, {
      user: '9002',
      include_home: true,
    });
    expect(home).toHaveProperty('data.home.house_rules', 'Quiet after 22:00.');
  });

  it('rejects invalid schemas and cursors bound to another filter', async () => {
    const search = findTool('couchers_search_users');
    const invalid = await executeTool(search, fakeGateway, {});
    expect(invalid).toHaveProperty('error.category', 'validation_error');
    const result = await executeTool(search, fakeGateway, {
      query: 'hiking',
      cursor: 'forged',
    });
    expect(result).toHaveProperty('error.category', 'validation_error');
  });

  it('maps bounded area and filter searches to the fixed search RPC', async () => {
    const calls: { method: string; request: Record<string, unknown> }[] = [];
    const gateway: ToolGateway = {
      async call(method, request) {
        calls.push({ method, request });
        return { results: [], nextPageToken: '' };
      },
    };
    await executeTool(findTool('couchers_search_users'), gateway, {
      area: { lat: 46.77, lng: 23.59, radius_km: 20 },
      name_only: true,
      hosting_status: ['can_host'],
      meetup_status: ['open_to_meetup'],
      guests: 2,
      languages: ['eng'],
      wheelchair_accessible: true,
      last_minute: true,
    });
    expect(calls[0]?.method).toBe('/org.couchers.api.search.Search/UserSearchV2');
    expect(calls[0]?.request.searchIn).toMatchObject({
      $case: 'searchInArea',
      searchInArea: { radius: 20_000 },
    });
    expect(calls[0]?.request.hostingStatusFilter).toEqual([2]);
    expect(calls[0]?.request.languageAbilityFilter).toEqual([{ code: 'eng', fluency: 2 }]);
    expect(calls[0]?.request.wheelchairAccessible).toBe(true);
    expect(calls[0]?.request.lastMinute).toBe(true);
  });

  it('projects response-rate buckets and duration percentiles', async () => {
    const result = await executeTool(findTool('couchers_get_response_rate'), fakeGateway, {
      user_id: '9002',
    });
    expect(result).toMatchObject({
      data: {
        user_id: '9002',
        response_rate: 'most',
        response_time_p33_seconds: 3600,
        response_time_p66_seconds: 7200,
      },
    });
  });

  it('keeps friend hydration bounded and handles unknown response-rate details', async () => {
    const calls: { method: string; request: Record<string, unknown> }[] = [];
    const gateway: ToolGateway = {
      async call(method, request) {
        calls.push({ method, request });
        if (method === '/org.couchers.api.core.API/ListFriends')
          return { userIds: Array.from({ length: 51 }, (_, index) => String(index + 1)) };
        if (method === '/org.couchers.api.core.API/GetLiteUsers')
          return { responses: [{ resp: { user: { userId: '1', username: 'one' } } }] };
        return { responseRate: { $case: 'rare', rare: { responseTimeP33: { seconds: 'bad' } } } };
      },
    };
    const friends = await executeTool(findTool('couchers_list_friends'), gateway, {
      hydrate: true,
    });
    expect(friends).toHaveProperty('data.total_available', 51);
    expect(friends).toHaveProperty('data.truncated', true);
    expect(calls[1]?.request.users).toHaveLength(50);
    const rate = await executeTool(findTool('couchers_get_response_rate'), gateway, {
      user_id: '1',
    });
    expect(rate).toMatchObject({ data: { response_rate: 'rare' } });
    expect(rate.data).not.toHaveProperty('response_time_p33_seconds');
  });

  it('bounds member-search continuation at ten pages', async () => {
    const search = findTool('couchers_search_users');
    const gateway: ToolGateway = {
      call: async () => ({ results: [], nextPageToken: 'next-page' }),
    };
    let cursor: string | undefined;
    let last: Record<string, unknown> = {};
    for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
      last = await executeTool(search, gateway, {
        query: 'hiking',
        ...(cursor === undefined ? {} : { cursor }),
      });
      const page = last.page as Record<string, unknown>;
      if (pageNumber < 9) {
        expect(page.has_more).toBe(true);
        cursor = page.next_cursor as string;
      }
    }
    expect(last).toHaveProperty('page.has_more', false);
    expect(last).toHaveProperty('page.limit_reached', true);
  });

  it('maps upstream failures and rejects results above the response budget', async () => {
    const denied: ToolGateway = {
      async call() {
        throw new RpcError(status.PERMISSION_DENIED, '/org.couchers.api.core.API/GetUser');
      },
    };
    const failure = await executeTool(findTool('couchers_get_user'), denied, { user: '9002' });
    expect(failure).toHaveProperty('error.category', 'scope_error');

    const message = 'x'.repeat(8 * 1024);
    const oversized: ToolGateway = {
      async call() {
        return {
          messages: Array.from({ length: 20 }, (_, index) => ({
            messageId: String(index + 1),
            content: { $case: 'text', text: { text: message } },
          })),
        };
      },
    };
    const result = await executeTool(findTool('couchers_get_chat_messages'), oversized, {
      group_chat_id: '7010',
    });
    expect(result).toHaveProperty('error.category', 'failed_precondition');
  });

  it('uses the single fixed RPC selected by public-trip and community selectors', async () => {
    const methods: string[] = [];
    const gateway: ToolGateway = {
      async call(method) {
        methods.push(method);
        return { publicTrips: [], communities: [] };
      },
    };
    await executeTool(findTool('couchers_list_public_trips'), gateway, {
      selector: { type: 'community', community_id: '11' },
    });
    await executeTool(findTool('couchers_list_communities'), gateway, {
      selector: { type: 'search', query: 'Cluj' },
    });
    expect(methods).toEqual([
      '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
      '/org.couchers.api.communities.Communities/SearchCommunities',
    ]);
  });
});
