import { afterEach, describe, expect, it } from 'vitest';
import { createServer } from '../../src/server/create-server.js';
import { setRuntimeForTests } from '../../src/runtime.js';
import { enabledTools } from '../../src/tools/toolsets.js';
import { baseConfig, fail, installRuntime, succeed } from '../helpers/runtime.js';
import { HostingStatus, MeetupStatus } from '../../src/gen/api.js';

afterEach(() => {
  setRuntimeForTests(undefined);
});

function registeredNames(config = baseConfig()): string[] {
  installRuntime(
    {
      api: {
        ping: succeed({
          user: { username: 'ada' },
          unseenMessageCount: 0,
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
          languageAbilities: [],
          hostingStatus: HostingStatus.HOSTING_STATUS_CAN_HOST,
          meetupStatus: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
        }),
      },
    },
    config,
  );
  const server = createServer();
  return Object.keys((server as unknown as { _registeredTools: Record<string, unknown> })._registeredTools ?? {});
}

describe('tool registry', () => {
  it('registers 19 tools by default and 22 when messages are enabled', () => {
    expect(enabledTools(['profiles', 'inbox', 'events'], false)).toHaveLength(19);
    expect(enabledTools(['profiles', 'inbox', 'events'], true)).toHaveLength(22);
    expect(enabledTools(['events'], false).map((tool) => tool.name)).toEqual([
      'couchers_search_events',
      'couchers_get_event',
      'couchers_list_public_trips',
      'couchers_list_communities',
    ]);
  });

  it('creates a server with ping registered', async () => {
    installRuntime({
      api: {
        ping: succeed({
          user: { username: 'ada' },
          unseenMessageCount: 2,
          unseenSentHostRequestCount: 0,
          unseenReceivedHostRequestCount: 1,
          pendingFriendRequestCount: 0,
          unseenNotificationCount: 0,
          unseenHostingHostRequestCount: 0,
          unseenSurfingHostRequestCount: 0,
          unseenPublicTripOfferCount: 0,
        }),
      },
    });
    const server = createServer();
    expect(server).toBeDefined();
    const ping = (
      server as unknown as {
        _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ structuredContent: { data: { username: string } } }> }>;
      }
    )._registeredTools['couchers_ping'];
    expect(ping).toBeDefined();
    const result = await ping!.handler({});
    expect(result.structuredContent.data.username).toBe('ada');
  });

  it('maps grpc failures to tool errors', async () => {
    installRuntime({
      api: {
        ping: fail({ code: 5, details: 'missing' }),
      },
    });
    const server = createServer();
    const ping = (
      server as unknown as {
        _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ isError?: boolean; structuredContent: { category: string } }> }>;
      }
    )._registeredTools['couchers_ping'];
    const result = await ping!.handler({});
    expect(result.isError).toBe(true);
    expect(result.structuredContent.category).toBe('not_found');
  });
});

describe('default tool count smoke', () => {
  it('does not throw when constructing the default server', () => {
    expect(() => registeredNames()).not.toThrow();
  });
});
