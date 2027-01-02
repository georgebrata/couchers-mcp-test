// Runs the applicable official MCP conformance scenarios and an MCP Inspector smoke test.
// Usage: npm run test:conformance
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCOPED_KEY } from '../fake-backend/server.js';
import { DEV_TOKEN, startDevStack } from '../fake-backend/stack.js';
import { freePort } from '../helpers/raw-http.js';

const CONFORMANCE = '@modelcontextprotocol/conformance@0.2.0';
const INSPECTOR = '@modelcontextprotocol/inspector@2.22.0';
const root = fileURLToPath(new URL('../..', import.meta.url));
const outDir = path.join(root, 'tests', 'compat', 'out');

// Scenarios that apply to a tools-only server. The rest need fixture tools, prompts or resources.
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

// Individual checks that need SDK fixture tools or capabilities this server does not offer.
const NOT_APPLICABLE = new Set([
  'sep-2575-server-rejects-undeclared-capability',
  'sep-2575-missing-capability-http-400',
  'sep-2575-http-server-no-independent-requests-on-stream',
  'sep-2575-server-no-log-without-loglevel',
  'sep-2549-prompts-list-caching-hints',
  'sep-2549-resources-list-caching-hints',
  'sep-2549-resources-templates-list-caching-hints',
]);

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

function run(args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number; out: string; err: string }>((resolve) => {
    const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['-y', ...args], {
      cwd: outDir,
      env: { ...process.env, ...env },
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    child.on('close', (code) => {
      resolve({ code: code ?? 1, out, err });
    });
  });
}

/** The conformance runner cannot send credentials, so a loopback proxy adds them. */
async function authProxy(target: number) {
  const proxy = http.createServer((req, res) => {
    const upstream = http.request(
      {
        host: '127.0.0.1',
        port: target,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, authorization: `Bearer ${DEV_TOKEN}` },
      },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    upstream.on('error', () => res.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  return { proxy, url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/mcp` };
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const stack = await startDevStack({
  port: await freePort(),
  passphrase: 'conformance-passphrase',
  unlimited: true,
  env: { MCP_HTTP_RATE_LIMIT: '10000' },
});
const { proxy, url } = await authProxy(stack.server.port);
let failed = 0;

const report = (name: string, ok: boolean, detail: string) => {
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}\n`);
  if (!ok) {
    failed++;
    process.stdout.write(`${detail.slice(-4000)}\n`);
  }
};

try {
  for (const [version, scenarios] of Object.entries(SCENARIOS)) {
    for (const scenario of scenarios) {
      const dir = path.join(outDir, version, scenario);
      const r = await run([
        CONFORMANCE,
        'server',
        '--url',
        url,
        '--scenario',
        scenario,
        '--spec-version',
        version,
        '-o',
        dir,
      ]);
      const failures = unexpectedFailures(dir);
      const ok = r.code === 0 || failures?.length === 0;
      report(`conformance ${version} ${scenario}`, ok, failures?.join('\n') ?? r.out + r.err);
    }
  }
  const as = await run([
    CONFORMANCE,
    'authorization',
    '--url',
    stack.server.url,
    '--scenario',
    'authorization-server-metadata-endpoint',
    '-o',
    path.join(outDir, 'auth'),
  ]);
  report('conformance authorization-server-metadata-endpoint', as.code === 0, as.out + as.err);

  const httpArgs = [
    '--transport',
    'http',
    '--server-url',
    `${stack.server.url}/mcp`,
    '--header',
    `Authorization: Bearer ${DEV_TOKEN}`,
  ];
  const listed = await run([INSPECTOR, '--cli', ...httpArgs, '--method', 'tools/list']);
  report(
    'inspector http tools/list',
    listed.code === 0 && listed.out.includes('couchers_ping'),
    listed.out + listed.err,
  );
  const called = await run([
    INSPECTOR,
    '--cli',
    ...httpArgs,
    '--method',
    'tools/call',
    '--tool-name',
    'couchers_ping',
  ]);
  report(
    'inspector http tools/call',
    called.code === 0 && called.out.includes('unseen'),
    called.out + called.err,
  );

  const stdioEnv = {
    COUCHERS_API_KEY: SCOPED_KEY,
    COUCHERS_GRPC_TARGET: stack.backend.target,
    COUCHERS_INSECURE_LOCALHOST: 'true',
    COUCHERS_LOG_LEVEL: 'error',
  };
  const stdio = await run([
    INSPECTOR,
    '--cli',
    ...Object.entries(stdioEnv).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    '--method',
    'tools/call',
    '--tool-name',
    'couchers_ping',
    '--',
    process.execPath,
    path.join(root, 'dist', 'index.js'),
  ]);
  report(
    'inspector stdio tools/call',
    stdio.code === 0 && stdio.out.includes('unseen'),
    stdio.out + stdio.err,
  );
} finally {
  proxy.closeAllConnections();
  proxy.close();
  await stack.close();
}
process.exit(failed ? 1 : 0);
