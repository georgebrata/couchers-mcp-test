import { afterEach, describe, expect, it } from 'vitest';
import { projectHostRequest, projectThread, projectUser } from '../../src/security/projection.js';
import { sanitizeText } from '../../src/security/sanitize.js';
import { redactValue } from '../../src/security/redaction.js';
import { HostingStatus, MeetupStatus, SleepingArrangement, SmokingLocation, User_FriendshipStatus } from '../../src/gen/api.js';
import { HostRequestStatus } from '../../src/gen/messages.js';
import { handleAuthorize, handleLogin, handleRegister, verifyAccessToken } from '../../src/auth/oauth-as.js';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';
import { baseConfig, installRuntime, succeed } from '../helpers/runtime.js';
import { callTool } from '../helpers/mcp.js';
import { setRuntimeForTests } from '../../src/runtime.js';
import { probeUnrestrictedKey } from '../../src/security/scope-probe.js';
import { loadAllowlist } from '../../src/security/allowlist.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';

afterEach(() => {
  setRuntimeForTests(undefined);
});

describe('branch coverage', () => {
  it('covers remaining projection and sanitizer branches', () => {
    expect(sanitizeText(null).text).toBe('');
    expect(sanitizeText('a\tb\nc').text).toBe('a\tb\nc');
    expect(redactValue(12)).toBe(12);
    expect(redactValue(['Bearer abc'])).toEqual(['Bearer [REDACTED]']);
    const user = projectUser(
      {
        userId: '1',
        username: 'ada',
        name: 'Ada',
        city: 'Berlin',
        timezone: 'UTC',
        aboutMe: 'x',
        aboutPlace: 'home',
        languageAbilities: [{ code: 'eng', fluency: 3 }],
        hostingStatus: HostingStatus.HOSTING_STATUS_CAN_HOST,
        meetupStatus: MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
        smokingAllowed: SmokingLocation.SMOKING_LOCATION_NO,
        sleepingArrangement: SleepingArrangement.SLEEPING_ARRANGEMENT_PRIVATE,
        friends: User_FriendshipStatus.NA,
        maxGuests: 2,
      } as never,
      true,
    );
    expect(user['about_place']).toBe('home');
    const request = projectHostRequest(
      {
        hostRequestId: '1',
        surferUserId: '1',
        hostUserId: '2',
        status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
        fromDate: '2027-01-01',
        toDate: '2027-01-02',
        timezone: 'UTC',
        lastSeenMessageId: '0',
        hostingCity: 'X',
        hostingLat: 0,
        hostingLng: 0,
        hostingRadius: 0,
        needHostRequestFeedback: false,
        isArchived: false,
        unseenMessageCount: 0,
        created: new Date('2027-01-01T00:00:00Z'),
        latestMessage: { messageId: '1', authorUserId: '1', text: { text: 'hi' } },
      } as never,
      true,
    );
    expect(request['latest_message']).toBeDefined();
    expect(projectThread({} as never, false)['kind']).toBe('unknown');
  });

  it('covers oauth password failure, static bearer, and invalid password hashes', async () => {
    expect(await verifyPassword('x', 'bad')).toBe(false);
    const config = baseConfig({
      mcpServerToken: 'static-token',
      publicUrl: 'http://127.0.0.1:8787',
    });
    const verified = await verifyAccessToken('static-token', config);
    expect(verified.clientId).toBe('static-bearer');

    const registered = await handleRegister(
      new Request('http://127.0.0.1/oauth/register', {
        method: 'POST',
        body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:9/cb'] }),
      }),
    );
    const client = (await registered.json()) as { client_id: string };
    const authorize = await handleAuthorize(
      new Request(
        `http://127.0.0.1/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9/cb')}&code_challenge=abc&code_challenge_method=S256`,
      ),
    );
    const nonce = (await authorize.text()).match(/name="nonce" value="([^"]+)"/)?.[1] ?? '';
    const form = new FormData();
    form.set('nonce', nonce);
    form.set('password', 'wrong');
    const denied = await handleLogin(new Request('http://127.0.0.1/oauth/login', { method: 'POST', body: form }), {
      ...config,
      operatorPasswordHash: await hashPassword('right'),
    });
    expect(await denied.text()).toMatch(/denied/);
  });

  it('covers probe failure that is not permission denied', async () => {
    await expect(
      probeUnrestrictedKey({
        clients: {
          blocking: {
            getBlockedUsers: (
              _r: unknown,
              _m: unknown,
              _o: unknown,
              cb: (err: { code: number; message: string }, res: unknown) => void,
            ) => cb({ code: 14, message: 'unavailable' }, null),
          },
        } as never,
        apiKey: 'k',
        allowlist: loadAllowlist(false),
        rateLimiter: new RateLimiter({ perToolPerMinute: 20, aggregatePerMinute: 60, maxConcurrency: 3 }),
      }),
    ).rejects.toThrow(/failed closed/);
  });

  it('covers remaining tool optional branches', async () => {
    installRuntime({
      api: {
        listFriends: succeed({ userIds: [] }),
        getLiteUsers: succeed({ responses: [{ query: 'missing', notFound: true }] }),
      },
      search: {
        userSearchV2: succeed({ results: [], nextPageToken: 'n', totalItems: 0 }),
        eventSearch: succeed({ events: [], nextPageToken: '', totalItems: 0 }),
      },
      references: {
        listReferences: succeed({ references: [], nextPageToken: '' }),
      },
    });
    expect((await callTool('couchers_list_friends', { hydrate: true })).isError).not.toBe(true);
    expect((await callTool('couchers_get_lite_users', { users: ['missing'] })).isError).not.toBe(true);
    expect((await callTool('couchers_search_users', { query: 'x', search_in_community_id: '4' })).isError).not.toBe(true);
    expect((await callTool('couchers_search_events', { search_in_community_id: '4', after: '2027-01-01T00:00:00Z' })).isError).not.toBe(true);
    expect((await callTool('couchers_list_references', { to_user_id: '2', page_token: 'abc' })).isError).not.toBe(true);
  });
});
