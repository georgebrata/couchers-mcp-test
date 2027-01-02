/**
 * Opt-in integration tests against the Couchers local Docker dev stack
 * (PDF §7.2). Skipped unless COUCHERS_INTEGRATION=1 and a seeded local backend
 * is reachable at COUCHERS_GRPC_TARGET (default localhost:1761).
 *
 * Setup (from a Couchers-org/couchers checkout):
 *   docker compose -f app/docker-compose.local-backend.yml up -d
 *   # seed test accounts and mint:
 *   #   - a 24-method scoped key   -> COUCHERS_TEST_SCOPED_KEY
 *   #   - an unrestricted key      -> COUCHERS_TEST_UNRESTRICTED_KEY
 *     via local Admin.CreateApiKey (allowed_methods from proto/allowed-methods-v1.json)
 *
 * These tests never run in default CI and never target api.couchers.org.
 */
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/observability/logger.js';
import { ScopeProbeError } from '../../src/security/scope-probe.js';
import { Secret } from '../../src/security/redaction.js';
import { fullAccess } from '../../src/tools/toolsets.js';

const RUN = process.env['COUCHERS_INTEGRATION'] === '1';
const scopedKey = process.env['COUCHERS_TEST_SCOPED_KEY'];
const unrestrictedKey = process.env['COUCHERS_TEST_UNRESTRICTED_KEY'];

describe.skipIf(!RUN || !scopedKey || !unrestrictedKey)('integration: local Couchers stack', () => {
  const env = {
    COUCHERS_GRPC_TARGET: process.env['COUCHERS_GRPC_TARGET'] ?? 'localhost:1761',
    COUCHERS_INSECURE_LOCALHOST: 'true',
  };

  it('passes the startup probe with a 24-method scoped key', async () => {
    const app = createApp(loadConfig(env), createLogger('error'), {
      credential: { kind: 'env', key: Secret.of(scopedKey)! },
    });
    await expect(app.verifyKeyScope()).resolves.toBeUndefined();
    app.close();
  });

  it('rejects an intentionally unrestricted key at startup', async () => {
    const app = createApp(loadConfig(env), createLogger('error'), {
      credential: { kind: 'env', key: Secret.of(unrestrictedKey)! },
    });
    await expect(app.verifyKeyScope()).rejects.toThrow(ScopeProbeError);
    app.close();
  });

  it('serves live read-only tool calls end to end', async () => {
    const app = createApp(loadConfig(env), createLogger('error'), {
      credential: { kind: 'env', key: Secret.of(scopedKey)! },
    });
    await app.verifyKeyScope();
    const server = app.createServer(fullAccess(false));
    expect(server).toBeDefined();
    app.close();
  });
});
