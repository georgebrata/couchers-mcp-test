// Runs the applicable official MCP conformance scenarios against a live server.
// Usage: npm run test:conformance
/* eslint-disable no-console -- CLI runner output */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/observability/logger.js';
import { Secret } from '../../src/security/redaction.js';
import { startHttp } from '../../src/transports/http.js';
import { SCOPED_KEY, startFakeBackend } from '../fake-backend/server.js';
import { DEV_TOKEN } from '../fake-backend/dev.js';
import { once } from 'node:events';
import http from 'node:http';

const CONFORMANCE = '@modelcontextprotocol/conformance@0.2.0';
const root = fileURLToPath(new URL('../..', import.meta.url));
const outDir = path.join(root, 'tests', 'compat', 'out');

// Scenarios that apply to a tools-only server.
const SCENARIOS: Record<string, string[]> = {
  '2026-07-28': [
    'server-stateless',
    'tools-list',
    'dns-rebinding-protection',
    'caching',
    'http-header-validation',
  ],
  '2025-11-25': ['server-initialize', 'ping', 'tools-list', 'dns-rebinding-protection'],
};

// Checks needing SDK fixture tools or capabilities this server does not offer.
const NOT_APPLICABLE = new Set([
  'sep-2575-server-rejects-undeclared-capability',
  'sep-2575-missing-capability-http-400',
  'sep-2575-http-server-no-independent-requests-on-stream',
  'sep-2575-server-no-log-without-loglevel',
  'sep-2549-prompts-list-caching-hints',
  'sep-2549-resources-list-caching-hints',
  'sep-2549-resources-templates-list-caching-hints',
]);

async function freePort(): Promise<number> {
  const server = http.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  server.close();
  await once(server, 'close');
  return port;
}

function unexpectedFailures(dir: string): string[] | undefined {
  if (!existsSync(dir)) return undefined;
  const files = readdirSync(dir)
    .map((d) => path.join(dir, d, 'checks.json'))
    .filter((p) => existsSync(p));
  if (files.length === 0) return undefined;
  return files.flatMap((p) =>
    (JSON.parse(readFileSync(p, 'utf8')) as { id: string; status: string; errorMessage?: string }[])
      .filter((c) => c.status === 'FAILURE' && !NOT_APPLICABLE.has(c.id))
      .map((c) => `${c.id}: ${c.errorMessage ?? ''}`),
  );
}

function run(args: string[]) {
  return new Promise<{ code: number; out: string; err: string }>((resolve) => {
    const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['-y', ...args], {
      cwd: outDir,
      env: process.env,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  });
}

// Boot a live server against the fake backend.
const backend = await startFakeBackend();
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const config = loadConfig({
  COUCHERS_GRPC_TARGET: backend.target,
  COUCHERS_INSECURE_LOCALHOST: 'true',
  COUCHERS_HTTP_PORT: String(port),
  COUCHERS_PUBLIC_URL: baseUrl,
  MCP_SERVER_TOKEN: DEV_TOKEN,
  MCP_OPERATOR_PASSPHRASE: 'conformance-passphrase',
});
const app = createApp(config, createLogger('error'), {
  credential: { kind: 'env', key: Secret.of(SCOPED_KEY)! },
});
await app.verifyKeyScope();
const handle = await startHttp(app);

let failures = 0;
try {
  for (const [version, scenarios] of Object.entries(SCENARIOS)) {
    for (const scenario of scenarios) {
      const dir = path.join(outDir, version, scenario);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const result = await run([
        CONFORMANCE,
        'server',
        '--url',
        `${baseUrl}/mcp`,
        '--scenario',
        scenario,
        '--protocol-version',
        version,
        '--auth-token',
        DEV_TOKEN,
        '--out-dir',
        dir,
      ]);
      const unexpected = unexpectedFailures(dir);
      if (result.code !== 0 && unexpected === undefined) {
        console.error(`FAIL ${version}/${scenario}: runner exited ${result.code}\n${result.err}`);
        failures += 1;
      } else if (unexpected && unexpected.length > 0) {
        console.error(`FAIL ${version}/${scenario}:\n  ${unexpected.join('\n  ')}`);
        failures += 1;
      } else {
        console.log(`PASS ${version}/${scenario}`);
      }
    }
  }
} finally {
  await handle.close();
  await backend.stop();
}

if (failures > 0) {
  console.error(`${failures} conformance scenario(s) failed`);
  process.exit(1);
}
console.log('All conformance scenarios passed');
